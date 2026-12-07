const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

export async function fetchKrxDailyCloses(code, request = fetch) {
  const origin = "https://finance.daum.net";
  const symbol = "A" + code;
  const response = await request(`${origin}/api/quote/${symbol}/days?symbolCode=${symbol}&page=1&perPage=60`, {
    headers: { "User-Agent": "Mozilla/5.0", Referer: `${origin}/quotes/${symbol}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`종가 HTTP ${response.status}`);
  const { data } = await response.json();
  if (!Array.isArray(data)) throw new Error("종가 일별 자료 확인 필요");
  return data.flatMap(row => {
    const date = row.date?.slice(0, 10);
    if (!dayPattern.test(date) || !Number.isFinite(row.tradePrice) || row.tradePrice <= 0) return [];
    const dayChange = Number.isFinite(row.changeRate) ? row.changeRate * 100 : null;
    return [{ date, close: row.tradePrice, dayChange }];
  }).sort((a, b) => b.date.localeCompare(a.date));
}
