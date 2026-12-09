import { financeMetrics, round } from "../public/lib/calc.js";

// Current quote and historical closes are in the listing currency. Share counts are units, not millions.
const endpoint = "https://query1.finance.yahoo.com";
const cache = new Map();
async function get(path, ttl) {
  const prior = cache.get(path);
  if (prior?.until > Date.now()) return prior.value;
  const value = fetch(endpoint + path, { headers: { "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(12000) }).then(async response => {
    if (!response.ok) throw Error("Yahoo Finance HTTP " + response.status);
    return response.json();
  });
  cache.set(path, { until: Date.now() + ttl, value });
  value.catch(() => { if (cache.get(path)?.value === value) cache.get(path).until = Date.now() + 30_000; });
  return value;
}

async function chart(code, range) {
  const json = await get("/v8/finance/chart/" + encodeURIComponent(code) + "?interval=1d&range=" + range, 60_000);
  const result = json.chart?.result?.[0];
  if (result?.meta?.symbol !== code || !(result.meta.regularMarketPrice > 0)) throw Error("Yahoo 시세 없음 " + code);
  return result;
}

function bars(result) {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: result.meta.exchangeTimezoneName,
    year: "numeric", month: "2-digit", day: "2-digit" });
  return (result.timestamp || []).map((ts,i) => ({
    date: date.format(ts * 1000), close: result.indicators.quote[0].close[i],
  })).filter(row => row.close > 0);
}

async function series(code, types) {
  const day = Math.floor(Date.now() / 86400000) * 86400;
  const params = new URLSearchParams({ symbol: code, type: types.join(","),
    period1: String(day - 730 * 86400), period2: String(day + 86400) });
  // Keep the key stable across polling cycles, and release keys from earlier calendar days.
  const path = "/ws/fundamentals-timeseries/v1/finance/timeseries/" + encodeURIComponent(code) + "?" + params;
  for (const [key, entry] of cache) if (entry.until <= Date.now()) cache.delete(key);
  const json = await get(path, 6 * 3600000);
  return json.timeseries?.result || [];
}

async function quoteFrom(stock, result) {
  const { meta } = result;
  if (meta.currency !== stock.cur) throw Error("시세 통화 확인 필요 " + stock.id);
  const [fxChart, sharesData] = await Promise.allSettled([chart(stock.cur + "KRW=X","5d"), series(stock.code,["shares_out"])]);
  const shares = sharesData.value?.find(row => row.shares_out);
  const timestamp = meta.regularMarketTime;
  const shareCount = shares?.shares_out?.findLast((n,i) => n > 0 && shares.timestamp[i] <= timestamp);
  const fx = fxChart.value?.meta?.regularMarketPrice;
  const price = meta.regularMarketPrice;
  const cap = shareCount > 0 ? price * shareCount / 1e6 : null;
  const at = new Date(timestamp * 1000).toISOString();
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: meta.exchangeTimezoneName }).format(timestamp * 1000);
  const prior = bars(result).findLast(row => row.date < date)?.close;
  const session = meta.currentTradingPeriod?.regular;
  const now = Date.now() / 1000;
  return { p:price, at, chg:prior > 0 ? round((price / prior - 1) * 100, 2) : null,
    cap:round(cap, 2), capKrw:cap != null && fx > 0 ? round(cap * fx / 100, 1) : null,
    tv:null, st:session && now >= session.start && now < session.end ? "OPEN" : "CLOSE" };
}

export async function regionalQuotes(stocks) {
  const rows = await Promise.allSettled(stocks.map(async stock => [
    stock.code, await quoteFrom(stock, await chart(stock.code, "5d")),
  ]));
  return Object.fromEntries(rows.filter(row => row.status === "fulfilled").map(row => row.value));
}

const fields = { rev:"OperatingRevenue", op:"OperatingIncome", ni:"NetIncome" };
async function financials(stock) {
  const types = ["quarterly","trailing"].flatMap(period => Object.values(fields).map(key => period + key));
  const result = await series(stock.code, types);
  const records = (type, period) => new Map((result.find(row => row[type])?.[type] || [])
    .filter(row => row.periodType === period && row.currencyCode === stock.cur && Number.isFinite(row.reportedValue?.raw))
    .map(row => [row.asOfDate, row.reportedValue.raw / 1e6]));
  const values = Object.fromEntries(Object.entries(fields).map(([key, name]) => [key, records("quarterly" + name, "3M")]));
  const dates = [...values.rev.keys()].sort();
  const quarter = financeMetrics({ periods: dates.map(d => ({ ym:d.slice(0,7) })),
    ...Object.fromEntries(Object.entries(values).map(([k,v]) => [k, dates.map(d => v.get(d) ?? null)])) });
  const ttm = Object.fromEntries(Object.entries(fields).map(([key,name]) => [key, records("trailing" + name, "TTM")]));
  const date = [...ttm.rev.keys()].sort().at(-1);
  if (!date) return quarter && { ...quarter, unit:stock.cur };
  const rev = ttm.rev.get(date), op = ttm.op.get(date);
  return { ...quarter, ttmYm:date.slice(0,7), unit:stock.cur, revTtm:round(rev,1),
    opTtm:round(op,1), niTtm:round(ttm.ni.get(date),1), opm:rev > 0 && op != null ? round(op / rev * 100,1) : null };
}

export async function regionalSnapshot(stock) {
  const [result, finance] = await Promise.all([chart(stock.code, "2y"), financials(stock).catch(() => null)]);
  return { quote:await quoteFrom(stock, result), history:bars(result), metrics:finance };
}
