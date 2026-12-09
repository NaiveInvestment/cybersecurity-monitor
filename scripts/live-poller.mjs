// GitHub Actions 장중 상시 폴러. 60초마다 네이버 일괄 시세를 받아 live 브랜치의 live.json 단일 커밋으로 강제 푸시한다.
// 크론 지연에 대비해 하루 여러 번 기동되며, 원격 live.json이 신선하면 대기하다가 앞선 폴러가 멈추면 이어받는다.
// --once: 한 번만 받아 live.json을 쓰고 끝낸다(푸시 없음, 로컬 확인용).
import { writeFileSync } from "node:fs";
import { comparisonSectorCodes, loadTrackedUniverse, loadUniverse } from "../src/universe.mjs";
import { fetchRealtime, fetchIndexRealtime } from "../src/naver.mjs";
import { publicSectorSnapshot } from "../src/public-relay.mjs";
import { regionalQuotes } from "../src/regional-markets.mjs";
import { quoteMarket, selectNxtPremarket } from "../public/lib/quote-status.js";
import { activeSessions, minutesToNextSession } from "../src/sessions.mjs";
import { configureBot, pushOrphan } from "../src/git-orphan.mjs";

import { acceptUsQuote, latestUsExtended } from "../public/lib/us-session.js";

import { createTradingQuotes } from "../src/trading-quotes.mjs";


const TICK_MS = 60000;
const FRESH_MS = 150000;                   // 원격이 이보다 새로우면 다른 폴러가 살아 있다고 본다
const MAX_AGE_MS = 5.5 * 3600 * 1000;      // 러너 6시간 한도 전에 스스로 끝내 다음 크론이 이어받게 한다
const WAIT_LIMIT_MIN = 45;                 // 다음 장 시작이 이보다 멀면 종료
const once = process.argv.includes("--once");
const startedAt = Date.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const universe = loadTrackedUniverse();
const groups = {
  kr: universe.stocks.filter((stock) => stock.kind === "KR"),
  regional: universe.stocks.filter(stock => stock.provider === "yahoo"),
  jp: universe.stocks.filter((stock) => stock.kind === "GL" && stock.country === "JP"),
  us: universe.stocks.filter((stock) => stock.kind === "GL" && quoteMarket(stock) === "US"),
};
const collectTrading = createTradingQuotes(groups.kr);
const krCodes = groups.kr.map((stock) => stock.code);
const krSet = new Set(krCodes);
const comparisonCodes = comparisonSectorCodes().filter((code) => !krSet.has(code));
const publicCodes = [...new Set([...comparisonSectorCodes(), ...loadUniverse().stocks.filter(stock => stock.kind === "KR").map(stock => stock.code)])];
const state = { q: {}, idx: {}, usExt: {}, sector: null };
let premarket = {};

async function remoteState() {
  if (!process.env.GITHUB_REPOSITORY) return null;
  try {
    const response = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/contents/live.json?ref=live`, {
      headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: "application/vnd.github.raw+json", "User-Agent": "live-poller" },
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

function absorb(stocks, quotes) {
  for (const stock of stocks) {
    const quote = quotes[stock.code];
    if (!quote) continue;
    if (quoteMarket(stock) === "US") {
      const prior = state.q[stock.id];
      if (!acceptUsQuote({ at: prior?.[5], st: prior?.[6] }, quote)) continue;
      const ext = latestUsExtended(quote, [state.usExt[stock.id], quote.ext]);
      if (ext) state.usExt[stock.id] = ext;
      else delete state.usExt[stock.id];
    }
    state.q[stock.id] = [quote.p, quote.chg, quote.cap, quote.capKrw, quote.tv, quote.at, quote.st];
  }
}

async function tick(sessions) {
  const jobs = [regionalQuotes(groups.regional).then(quotes => absorb(groups.regional, quotes))];
  if (sessions.kr) jobs.push(Promise.resolve(collectTrading()).then(data => { state.trading = data; }).catch(() => {}));
  const kr = sessions.kr ? fetchRealtime("KR", krCodes, { includeNxtPreMarket: true }) : null;
  if (kr) jobs.push(kr.then((quotes) => {
    absorb(groups.kr, quotes);
    premarket = Object.fromEntries(groups.kr
      .filter(stock => quotes[stock.code]?.nxtPre && quotes[stock.code].st !== "OPEN")
      .map(stock => [stock.id, quotes[stock.code].nxtPre]));
  }));
  if (sessions.asia) {
    const indices = fetchIndexRealtime("KR", ["KOSPI", "KOSDAQ"]);
    const comparison = fetchRealtime("KR", comparisonCodes, { attempts: 1 });
    jobs.push(fetchRealtime("GL", groups.jp.map((stock) => stock.code)).then((quotes) => absorb(groups.jp, quotes)));
    jobs.push(indices.then((quotes) => { if (quotes.KOSDAQ) state.idx.KOSDAQ = quotes.KOSDAQ; }));
    jobs.push(Promise.all([kr, comparison, indices]).then(([stocks, extra, benchmarks]) => {
      const sector = publicSectorSnapshot({ quotes: { ...stocks, ...extra }, indices: benchmarks }, publicCodes);
      if (sector) state.sector = sector;
    }));
  }
  if (sessions.us) {
    jobs.push(fetchRealtime("GL", groups.us.map((stock) => stock.code)).then((quotes) => absorb(groups.us, quotes)));
    jobs.push(fetchIndexRealtime("GL", [".IXIC"]).then((quotes) => { if (quotes[".IXIC"]) state.idx.IXIC = quotes[".IXIC"]; }));
  }
  const results = await Promise.allSettled(jobs);
  const failed = results.filter((result) => result.status === "rejected");
  if (failed.length === results.length) throw new Error(failed[0].reason.message);
  const nxtPre = selectNxtPremarket(premarket, Object.keys(premarket));
  writeFileSync("live.json", JSON.stringify({ asOf: new Date().toISOString(), sessions, ...state, ...(nxtPre ? { nxtPre } : {}) }));
  return Object.keys(state.q).length;
}

async function main() {
  if (once) {
    const count = await tick({ kr: true, asia: true, us: true });
    console.log(`live.json 작성: ${count}종목`);
    return;
  }
  configureBot();
  let active = false;
  while (true) {
    if (Date.now() - startedAt > MAX_AGE_MS) { console.log("가동 한도 도달, 다음 폴러에 넘김"); break; }
    const sessions = activeSessions();
    if (!sessions.kr && !sessions.us) {
      const wait = minutesToNextSession();
      if (wait > WAIT_LIMIT_MIN) { console.log(`다음 장까지 ${wait}분, 종료`); break; }
      await sleep(60000);
      continue;
    }
    if (!active) {
      const remote = await remoteState();
      if (remote?.asOf && Date.now() - Date.parse(remote.asOf) < FRESH_MS) { await sleep(60000); continue; }
      if (remote?.q) Object.assign(state.q, remote.q);       // 닫힌 시장의 마지막 값은 이어받는다
      if (remote?.trading?.rows) state.trading = remote.trading;
      if (remote?.usExt) Object.assign(state.usExt, remote.usExt);
      if (remote?.idx) Object.assign(state.idx, remote.idx);
      if (remote?.sector) state.sector = publicSectorSnapshot(remote.sector, publicCodes);
      active = true;
      console.log("활성 폴러로 전환");
    }
    try {
      const count = await tick(sessions);
      pushOrphan("live", [{ path: "live.json", name: "live.json" }], "live");
      console.log(new Date().toISOString(), `${count}종목`, JSON.stringify(sessions));
    } catch (error) {
      console.error("tick 실패:", error.message);
    }
    await sleep(TICK_MS);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
