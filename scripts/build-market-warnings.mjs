import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fetchDaily, fetchIndexRealtime, getJson, mapLimit } from "../src/naver.mjs";
import { addDays, intradayPriceBases, KIND_WARNINGS, lastClosedDate, marketDay,
  officialForStock, priceChecks } from "../src/market-warnings.mjs";
import { noticeWindow, resolveMarketWarningNotices } from "../src/market-warning-notices.mjs";
import { addReleaseReviews, releaseReviewFor } from "../src/kind-release-notices.mjs";
import { collectWarningLimits } from "../src/warning-limits.mjs";
import { marketTransitionNotices } from "../src/warning-transitions.mjs";
import { fetchKrxDailyCloses } from "../src/krx-daily-closes.mjs";
import { loadTrackedUniverse, ROOT } from "../src/universe.mjs";

const args = process.argv.slice(2);
function option(name) {
  const position = args.indexOf(name);
  return position === -1 ? null : args[position + 1];
}
const outDir = option("--out") || join(ROOT, "_site", "data");
const evidence = option("--evidence");
const backupPath = option("--notices");
const now = Date.now();
const today = marketDay(now);
const compact = day => day.replaceAll("-", "");
const range = { start: compact(addDays(today, -400)), end: compact(addDays(today, 1)), attempts: 2 };
const stocks = loadTrackedUniverse().stocks.filter(stock => stock.kind === "KR");
let backup = null;
if (backupPath) {
  try { backup = JSON.parse(readFileSync(backupPath, "utf8")); }
  catch { console.warn("KIND 브랜치 수집본을 읽지 못함"); }
}

function save(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const pending = `${path}.${process.pid}.tmp`;
  writeFileSync(pending, JSON.stringify(data));
  renameSync(pending, path);
}

const marketCodes = [...new Set(stocks.map(stock => stock.market))];
const [indices, histories, regularCloses, marketQuotes, statusChecks, notices] = await Promise.all([
  Promise.all(marketCodes.map(async code => [code,
    await fetchDaily("KR", code, { ...range, type: "index" }).catch(() => [])])),
  mapLimit(stocks, 7, stock => fetchDaily("KR", stock.code, range)),
  mapLimit(stocks, 6, stock => fetchKrxDailyCloses(stock.code)),
  fetchIndexRealtime("KR", marketCodes, { attempts: 1 }).catch(() => ({})),
  mapLimit(stocks, 6, async stock => {
    const basic = await getJson(`https://m.stock.naver.com/api/stock/${stock.code}/basic`, { attempts: 1 });
    if (basic?.itemCode !== stock.code || !basic.stockName) throw new Error("종목 현황 확인 필요");
    return basic.marketAlertType?.text || "";
  }),
  resolveMarketWarningNotices(today, now, fetch, backup),
]);
const byMarket = Object.fromEntries(indices);
const { official, errors, officialCheckedAt, fallbackLevels } = notices;
if (fallbackLevels.length < 3) await addReleaseReviews(official, stocks, today);
const [transitions, limits] = await Promise.all([
  marketTransitionNotices(official, stocks, today, fetch, notices.transitionBackup),
  collectWarningLimits(official, stocks, today),
]);

// The overnight build also prepares the next KRX session before its first quote.
const calendarScript = [
  "import exchange_calendars as xc, json, sys",
  "days = xc.get_calendar('XKRX').sessions_in_range(sys.argv[1], sys.argv[2])",
  "print(json.dumps(days.strftime('%Y-%m-%d').tolist()))",
].join("\n");
const sessions = JSON.parse(execFileSync(process.platform === "win32" ? "python" : "python3",
  ["-c", calendarScript, addDays(today, -45), addDays(today, 21)], { encoding: "utf8" }));

const rows = Object.fromEntries(stocks.map((stock, index) => {
  const benchmark = byMarket[stock.market] || [];
  const cutoff = lastClosedDate(now, marketQuotes[stock.market]);
  const permittedDates = benchmark.filter(point => point.date <= cutoff).map(point => point.date);
  // A notice may take effect today before today’s price row is final.
  const calendar = [...new Set([...permittedDates, ...benchmark
    .filter(point => point.date === today).map(point => point.date)])];
  const history = histories[index].value || [];
  const directCloses = regularCloses[index].value || [];
  const savedCloses = notices.regularCloses?.[stock.id] || [];
  const regular = [...new Map([...savedCloses, ...directCloses].map(row => [row.date, row])).values()]
    .sort((a, b) => b.date.localeCompare(a.date));
  function sessionBases(target) {
    const idx = sessions.indexOf(target);
    if (idx < 1) return null;
    const previous = sessions[idx - 1];
    const bases = intradayPriceBases(history, benchmark, target, previous, previous);
    const warningDay = warning && target >= warning.effective ?
      1 + regular.filter(point => point.date >= warning.effective && point.date < target).length : null;
    return bases && { ...bases, tradingSession: true, followingDate: sessions[idx + 1],
      twoSessionsAgo: sessions[idx - 2], warningDay };
  }
  const next = sessions.find(day => day > today);
  const latest = permittedDates.at(-1);
  const nextReady = next && sessions[sessions.indexOf(next) - 1] === latest;
  const designation = officialForStock(stock, official, today, calendar);
  if (limits[stock.id]) designation.upperLimit = limits[stock.id];
  for (const key of ["active", "upcoming"]) {
    designation[key] = designation[key].map(row => ({
      ...row, releaseReview: releaseReviewFor(row, sessions, today, regular, cutoff),
    }));
  }
  const crossCheck = statusChecks[index];
  const names = { attention: "투자주의", warning: "투자경고", danger: "투자위험" };
  const currentLevels = designation.active.map(n => names[n.level]);
  if (crossCheck.error && !currentLevels.length) designation.complete = false;
  if (crossCheck.value && !currentLevels.includes(crossCheck.value)) {
    designation.complete = false;
    designation.recheck = ["투자주의", "투자경고", "투자위험"].includes(crossCheck.value) ? crossCheck.value : "";
  }
  const prices = priceChecks(history, benchmark, cutoff);
  const latestRegular = regular.findIndex(point => point.date <= cutoff);
  const close = regular[latestRegular];
  const previous = latestRegular >= 0 ? regular[latestRegular + 1] : null;
  const officialClose = close ? { ...close, previousClose: previous?.close, previousDate: previous?.date } : null;
  const warning = designation.active.find(row => row.level === "warning");
  delete designation.warningPreviewCandidate;
  if (transitions[stock.id]) {
    designation.transitions = transitions[stock.id];
    if (warning) {
      const designationPrevious = sessions[sessions.indexOf(warning.effective) - 1];
      designation.transitions.designationClose = regular.find(point => point.date === designationPrevious)?.close;
      const preview = designation.transitions.haltPreview;
      if (preview && preview.date === close?.date) {
        const index = sessions.indexOf(preview.date);
        if (sessions[index - 1] === previous?.date && sessions[index - 2] === preview.baseDate &&
            sessions[index + 1] === preview.possibleHaltDate) {
          preview.settledBase = regular.find(point => point.date === preview.baseDate)?.close;
        }
      }
    }
  }
  return [stock.id, { official: designation, prices, officialClose,
    intraday: sessionBases(today), nextSession: nextReady ? sessionBases(next) : null }];
}));
const payload = { checkedAt: new Date(now).toISOString(), officialDate: today, officialCheckedAt, source: KIND_WARNINGS,
  errors, fallbackLevels, stocks: rows };
save(join(outDir, "market-warnings.json"), payload);
const { attention: from, longFrom, until } = noticeWindow(today);
if (evidence) save(evidence, { payload, filters: { from, longFrom, until }, official, indices: byMarket,
  history: Object.fromEntries(stocks.map((stock, index) => [stock.id, histories[index].value || []])) });
console.log(`시장경보: 공시 ${3 - Object.keys(errors).length}/3, 가격 비교 ${Object.values(rows)
  .filter(row => row.prices?.checks.some(check => check.result !== null)).length}/${stocks.length}`);
if (Object.keys(errors).length) console.warn("KIND 확인 실패:", JSON.stringify(errors));
if (fallbackLevels.length) console.log(`KIND 수집본 사용: ${fallbackLevels.join(", ")} (${officialCheckedAt})`);
