import { mapLimit } from "./naver.mjs";
import { officialForStock } from "./market-warnings.mjs";

// Use the provider's actual limit. Previous close * 1.3 is not a reliable
// substitute on dates with adjusted base prices or special trading rules.
export async function collectWarningLimits(official, stocks, today, request = fetch) {
  const eligible = stocks.filter(stock => {
    const status = officialForStock(stock, official, today, []);
    return status.active.length || status.warningPreviewCandidate;
  });
  const origin = "https://finance.daum.net";
  const results = await mapLimit(eligible, 5, async stock => {
    const symbol = "A" + stock.code;
    const response = await request(`${origin}/api/quotes/${symbol}`, {
      headers: { "User-Agent": "Mozilla/5.0", Referer: `${origin}/quotes/${symbol}` },
      signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) return null;
    const { date, symbolCode, upperLimitPrice: price, basePrice } = await response.json();
    if (date !== today || symbolCode !== symbol || !Number.isSafeInteger(price) ||
        !Number.isSafeInteger(basePrice) || basePrice <= 0 || price <= basePrice) return null;
    return [stock.id, { date, price }];
  });
  return Object.fromEntries(results.flatMap(result => result.value ? [result.value] : []));
}
