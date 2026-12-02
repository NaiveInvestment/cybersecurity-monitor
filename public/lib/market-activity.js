import { krxDate } from "./sector-index.js";

export const marketPeriodLabels = { "1D": "1일", "1W": "1주", "1M": "1개월", "3M": "3개월", "6M": "6개월", "YTD": "연초 이후", "1Y": "1년" };
export const marketMonthRanges = { "1M": 1, "3M": 3, "6M": 6, "1Y": 12 };

export function marketRangeStart(end, period) {
  return shiftMarketMonths(end, -marketMonthRanges[period]);
}

export function shiftMarketMonths(end, months) {
  const date = new Date(`${end}T00:00:00Z`);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const days = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, days));
  return date.toISOString().slice(0, 10);
}

export function currentMarketActivity(stocks, now = new Date()) {
  const date = krxDate(now.toISOString());
  const domestic = stocks.filter(stock => stock.kind === "KR");
  const quotes = domestic.map(stock => stock.q).filter(q => krxDate(q?.at) === date);
  if (!quotes.length) return null;

  const caps = quotes.map(quote => quote.capKrw ?? quote.cap);
  const amounts = quotes.map(quote => quote.tv).filter(value => Number.isFinite(value) && value >= 0);
  const cap = quotes.length === domestic.length && caps.every(value => Number.isFinite(value) && value > 0)
    ? caps.reduce((sum, value) => sum + value, 0) : null;
  const turnover = amounts.length ? amounts.reduce((sum, value) => sum + value, 0) : null;
  if (cap == null && turnover == null) return null;

  return {
    date, cap, turnover, turnoverCount: amounts.length, listed: domestic.length, live: true,
    constituents: cap == null ? null : Object.fromEntries(domestic.map((stock, index) => [stock.code ?? stock.id, caps[index]])),
    time: new Date(Math.min(...quotes.map(quote => Date.parse(quote.at)))).toISOString(),
  };
}
