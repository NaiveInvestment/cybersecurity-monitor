import { createServer } from "node:http";
import { selectNxtPremarket } from "../public/lib/quote-status.js";

import { latestUsExtended } from "../public/lib/us-session.js";

// Only public quote fields cross this boundary. No local health, files or credentials.
export function publicQuotes(payload, ids, now = Date.now()) {
  if (!payload?.q || !Number.isFinite(Date.parse(payload.asOf)) || Math.abs(now - Date.parse(payload.asOf)) > 30000) return null;
  const q = {};
  const quoteSources = {};
  const usExt = {};
  const kiwoom = payload.feed?.active === true && payload.feed?.stocks > 0;
  const naverFresh = Number.isFinite(Date.parse(payload.naver?.at)) && now - Date.parse(payload.naver.at) < 45000;
  if(!naverFresh) return null;
  for (const id of ids) {
    const row = payload.q[id];
    if (!naverFresh && !(kiwoom && row?.[7] === "kiwoom" && now-Date.parse(row[5])<120000)) continue;
    if (!Array.isArray(row) || !(row[0] > 0) || !Number.isFinite(row[0]) || !Number.isFinite(Date.parse(row[5]))) continue;
    q[id] = row.slice(0, 7).map((v, i) => i < 5 ? (Number.isFinite(v) ? v : null) : i === 5 ? new Date(v).toISOString() : v === "OPEN" ? "OPEN" : "CLOSE");
    if (payload.usExt?.[id] && !/^\d{6}$/.test(id)) {
      const ext = latestUsExtended({ p: row[0], at: row[5], st: row[6] }, [payload.usExt[id]], now);
      if (ext) usExt[id] = ext;
    }
    if (row[7] === "kiwoom" || row[7] === "naver" || row[7] === "yahoo") quoteSources[id] = row[7];
  }
  if (!kiwoom && !naverFresh) return null;
  const idx={};
  if(naverFresh) for(const id of ['KOSDAQ','IXIC']) {
    const value=payload.idx?.[id];
    if(value?.p>0&&Number.isFinite(value.p)&&Number.isFinite(Date.parse(value.at))) idx[id]=Object.fromEntries(['p','chg','at','st'].filter(k=>value[k]!=null).map(k=>[k,value[k]]));
  }
  const preIds = Object.keys(q).filter(id => /^\d{6}$/.test(id) && q[id][6] !== "OPEN");
  const nxtPre = selectNxtPremarket(payload.nxtPre, preIds, now);
  return { asOf: payload.asOf, q, idx, quoteSources, usExt, ...(nxtPre ? { nxtPre } : {}),
    source: kiwoom ? "국내 키움 실시간, 해외 네이버 10초" : "네이버 금융 10초 갱신" };
}

function sectorQuote(value) {
  const time = Date.parse(value?.at);
  if (!Number.isFinite(value?.p) || value.p <= 0 || !Number.isFinite(time)) return null;
  const fields = Object.fromEntries(["p", "chg", "cap", "previousClose"].filter(key => Number.isFinite(value[key])).map(key => [key, value[key]]));
  return { ...fields, at: new Date(time).toISOString(), st: value.st === "OPEN" ? "OPEN" : "CLOSE",
    src: value.src === "kiwoom" ? "kiwoom" : "naver" };
}

export function publicSectorSnapshot(snapshot, codes) {
  if (!snapshot) return null;
  const select = (values, keys) => Object.fromEntries(keys
    .map(key => [key, sectorQuote(values?.[key])]).filter(([, quote]) => quote));
  const indices = select(snapshot.indices, ["KOSPI", "KOSDAQ"]);
  const quotes = select(snapshot.quotes, codes);
  return indices.KOSPI && indices.KOSDAQ && Object.keys(quotes).length ? { quotes, indices } : null;
}

function publicMarketWarnings(input, domesticIds) {
  if (!input?.stocks || !Number.isFinite(Date.parse(input.checkedAt)) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.officialDate)) return null;
  const stocks = Object.fromEntries(domesticIds.flatMap(id => {
    const row = input.stocks[id];
    if (!row) return [];
    const { official, prices, officialClose, intraday, nextSession } = row;
    return [[id, { official, prices, officialClose, intraday, nextSession }]];
  }));
  return Object.keys(stocks).length > 0 ? {
    checkedAt: input.checkedAt, officialCheckedAt: input.officialCheckedAt,
    officialDate: input.officialDate, stocks,
  } : null;
}

export function createQuoteRelay({ getPayload, ids, getSector, getMarketWarnings, marketWarningIds = [],
  sectorCodes = [], origin = "https://naiveinvestment.github.io" }) {
  return createServer(async (req, res) => {
    const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": origin, "Vary": "Origin" };
    const pathname = req.url?.split("?")[0];
    if (req.method !== "GET") { res.writeHead(404, headers).end('{}'); return; }
    if (pathname === "/market-warnings.json" && getMarketWarnings) {
      const input = await Promise.resolve().then(getMarketWarnings).catch(() => null);
      const warnings = publicMarketWarnings(input, marketWarningIds);
      res.writeHead(warnings ? 200 : 503, headers).end(JSON.stringify(warnings ?? {}));
      return;
    }
    if (pathname !== "/live.json") { res.writeHead(404, headers).end('{}'); return; }
    const payload = publicQuotes(getPayload(), ids);
    if (!payload) { res.writeHead(503, headers).end('{}'); return; }
    if (getSector && new URL(req.url, "http://localhost").searchParams.get("sector") === "1") {
      payload.sector = publicSectorSnapshot(getSector(), sectorCodes);
    }
    res.writeHead(200, headers).end(JSON.stringify(payload));
  });
}
