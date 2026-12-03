import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fetchDaily, fetchIndexRealtime, getJson, mapLimit } from "../src/naver.mjs";
import { addDays, fetchKindWarnings, intradayPriceBases, KIND_WARNINGS, lastClosedDate, marketDay,
  officialForStock, priceChecks } from "../src/market-warnings.mjs";
import { loadTrackedUniverse, ROOT } from "../src/universe.mjs";

const args = process.argv.slice(2);
function option(name) {
  const position = args.indexOf(name);
  return position === -1 ? null : args[position + 1];
}
const outDir = option("--out") || join(ROOT, "_site", "data");
const evidence = option("--evidence");
const now = Date.now();
const today = marketDay(now);
const compact = day => day.replaceAll("-", "");
const range = { start: compact(addDays(today, -400)), end: compact(addDays(today, 1)), attempts: 2 };
const levels = ["attention", "warning", "danger"];
const stocks = loadTrackedUniverse().stocks.filter(stock => stock.kind === "KR");

function save(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const pending = `${path}.${process.pid}.tmp`;
  writeFileSync(pending, JSON.stringify(data));
  renameSync(pending, path);
}

const marketCodes = [...new Set(stocks.map(stock => stock.market))];
const [indices, histories, marketQuotes, statusChecks] = await Promise.all([
  Promise.all(marketCodes.map(async code => [code,
    await fetchDaily("KR", code, { ...range, type: "index" }).catch(() => [])])),
  mapLimit(stocks, 7, stock => fetchDaily("KR", stock.code, range)),
  fetchIndexRealtime("KR", marketCodes, { attempts: 1 }).catch(() => ({})),
  mapLimit(stocks, 6, async stock => {
    const basic = await getJson(`https://m.stock.naver.com/api/stock/${stock.code}/basic`, { attempts: 1 });
    if (basic?.itemCode !== stock.code || !basic.stockName) throw new Error("종목 현황 확인 필요");
    return basic.marketAlertType?.text || "";
  }),
]);
const byMarket = Object.fromEntries(indices);
const from = addDays(today, -38);
const until = addDays(today, 7);
const longFrom = addDays(until, -364);
const kindResponses = await Promise.allSettled(levels.map(level =>
  fetchKindWarnings(level, level === "attention" ? from : longFrom, until)));
const errors = {};
const official = Object.fromEntries(levels.map((level, index) => {
  const result = kindResponses[index];
  if (result.status === "fulfilled") return [level, { rows: result.value }];
  errors[level] = result.reason.message;
  return [level, null];
}));

// The overnight build also prepares the next KRX session before its first quote.
const calendarScript = [
  "import exchange_calendars as xc, json, sys",
  "days = xc.get_calendar('XKRX').sessions_in_range(sys.argv[1], sys.argv[2])",
  "print(json.dumps(days.strftime('%Y-%m-%d').tolist()))",
].join("\n");
const sessions = JSON.parse(execFileSync(process.platform === "win32" ? "python" : "python3",
  ["-c", calendarScript, addDays(today, -21), addDays(today, 21)], { encoding: "utf8" }));

const rows = Object.fromEntries(stocks.map((stock, index) => {
  const benchmark = byMarket[stock.market] || [];
  const cutoff = lastClosedDate(now, marketQuotes[stock.market]);
  const permittedDates = benchmark.filter(point => point.date <= cutoff).map(point => point.date);
  // A notice may take effect today before today’s price row is final.
  const calendar = [...new Set([...permittedDates, ...benchmark
    .filter(point => point.date === today).map(point => point.date)])];
  const history = histories[index].value || [];
  function sessionBases(target) {
    const idx = sessions.indexOf(target);
    if (idx < 1) return null;
    const previous = sessions[idx - 1];
    const bases = intradayPriceBases(history, benchmark, target, previous, previous);
    return bases && { ...bases, tradingSession: true };
  }
  const next = sessions.find(day => day > today);
  const latest = permittedDates.at(-1);
  const nextReady = next && sessions[sessions.indexOf(next) - 1] === latest;
  const designation = officialForStock(stock, official, today, calendar);
  const crossCheck = statusChecks[index];
  const names = { attention: "투자주의", warning: "투자경고", danger: "투자위험" };
  const currentLevels = designation.active.map(n => names[n.level]);
  if (crossCheck.error && !currentLevels.length) designation.complete = false;
  if (crossCheck.value && !currentLevels.includes(crossCheck.value)) {
    designation.complete = false;
    designation.recheck = ["투자주의", "투자경고", "투자위험"].includes(crossCheck.value) ? crossCheck.value : "";
  }
  return [stock.id, { official: designation,
    prices: priceChecks(history, benchmark, cutoff),
    intraday: sessionBases(today), nextSession: nextReady ? sessionBases(next) : null }];
}));
const payload = { checkedAt: new Date(now).toISOString(), officialDate: today, source: KIND_WARNINGS, errors, stocks: rows };
save(join(outDir, "market-warnings.json"), payload);
if (evidence) save(evidence, { payload, filters: { from, longFrom, until }, official, indices: byMarket,
  history: Object.fromEntries(stocks.map((stock, index) => [stock.id, histories[index].value || []])) });
console.log(`시장경보: 공시 ${3 - Object.keys(errors).length}/3, 가격 비교 ${Object.values(rows)
  .filter(row => row.prices?.checks.some(check => check.result !== null)).length}/${stocks.length}`);
if (Object.keys(errors).length) console.warn("KIND 확인 실패:", JSON.stringify(errors));
