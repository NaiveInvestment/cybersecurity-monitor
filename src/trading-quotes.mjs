export const periods = [5, 15, 30, 60];
const minuteMs = 60_000;
const dateKey = minute => new Date(minute * minuteMs + 9 * 3_600_000).toISOString().slice(0, 10);

async function fetchMinutes(code) {
  const symbol = "A" + code;
  const origin = "https://finance.daum.net";
  const url = origin + "/api/quote/" + symbol + "/times?symbolCode=" + symbol + "&page=1&perPage=125";
  const response = await fetch(url, {
    headers: { Referer: origin + "/quotes/" + symbol, "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(4500),
  });
  if (!response.ok) throw new Error("분별 체결 조회 실패");
  const { data } = await response.json();
  if (!Array.isArray(data)) throw new Error("분별 체결 형식 오류");
  const bars = new Map();
  for (const row of data) {
    const time = Date.parse(row.date.replace(" ", "T") + "+09:00");
    if (!Number.isFinite(time) || row.symbolCode !== symbol || !Number.isSafeInteger(row.periodTradePrice) ||
        row.periodTradePrice < 0 || !Number.isFinite(row.tradePrice) || row.tradePrice <= 0) {
      throw new Error("체결 시각 또는 금액 오류");
    }
    const minute = Math.floor(time / minuteMs);
    bars.set(minute, { minute, amount: row.periodTradePrice, price: row.tradePrice });
  }
  return [...bars.values()].sort((a, b) => a.minute - b.minute);
}

// 'end' is exclusive. Every ranked stock uses the same completed minute and Korean date.
export function summarizeMinutes(bars, end) {
  const day = dateKey(end - 1);
  const sameDay = bars.filter(bar => dateKey(bar.minute) === day && bar.minute < end);
  const last = sameDay.at(-1);
  const total = (start, stop) => {
    if (!last || sameDay[0].minute > start) return null;
    return sameDay.reduce((sum, bar) => bar.minute >= start && bar.minute < stop ? sum + bar.amount : sum, 0);
  };
  const windows = periods.map(period => {
    const current = total(end - period, end);
    const previous = total(end - 2 * period, end - period);
    const rate = current !== null && previous > 0 ? (current - previous) / previous * 100 : null;
    const base = sameDay.findLast(bar => bar.minute < end - period);
    return { current, previous, rate, basePrice: base?.price ?? null,
      baseAt: base ? new Date(base.minute * minuteMs).toISOString() : null };
  });
  return { price: last?.price ?? null, lastAt: last ? new Date(last.minute * minuteMs).toISOString() : null, windows };
}

export function createTradingQuotes(stocks, request = fetchMinutes, clock = Date.now) {
  let cache, pending;
  async function collect() {
    const started = clock();
    const clockMinute = Math.floor(started / minuteMs);
    const series = new Map();
    let cursor = 0;
    async function worker() {
      while (cursor < stocks.length) {
        const { code, listingDate } = stocks[cursor++];
        const firstMinute = listingDate ? Date.parse(listingDate + "T09:00:00+09:00") / minuteMs : null;
        if (firstMinute != null && clockMinute < firstMinute) continue;
        try {
          const bars = await request(code);
          series.set(code, firstMinute == null ? bars : bars.filter(bar => bar.minute >= firstMinute));
        } catch { series.set(code, null); }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, stocks.length) }, worker));
    const minutes = [...series.values()].flatMap(bars => (bars || []).map(bar => bar.minute))
      .filter(minute => minute <= clockMinute);
    if (!minutes.length) throw new Error("분별 체결 자료 없음");
    const newest = Math.max(...minutes);
    const end = Math.min(newest + 1, clockMinute);
    // The first in-progress bar on a new day must not revive yesterday's windows.
    const day = dateKey(newest);
    const rows = stocks.map(({ code, name }) => {
      const bars = series.get(code);
      const onDay = (bars || []).filter(bar => dateKey(bar.minute) === day);
      return { code, name, available: !!onDay.length, ...summarizeMinutes(onDay, end) };
    });
    cache = { checkedAt: new Date(clock()).toISOString(), asOf: new Date(end * minuteMs).toISOString(), rows };
    return cache;
  }
  return () => {
    if (cache && clock() - Date.parse(cache.checkedAt) < 20_000) return cache;
    pending ??= collect().finally(() => { pending = null; });
    return pending;
  };
}
