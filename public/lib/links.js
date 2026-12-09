import { stockDisplayName, stockListing, stockSearchTerms } from "./stock-label.js";
// 해외 연결 탭의 순수 계산. 레이어(또는 테마)마다 해외 종목의 동일가중 평균 등락과 같은 기능의 국내 종목을 묶는다.
import { pct, mean } from "./calc.js";

export const PERIODS = [
  { id: "1D", label: "1일" },
  { id: "1W", label: "1주" },
  { id: "1M", label: "1개월" },
];

// 1일은 현재 시세의 전일 대비 등락률, 1주와 1개월은 종목표와 같은 기준가(b.w1, b.m1) 대비 수익률이다.
export function periodReturn(stock, period) {
  const quote = stock?.q;
  if (!quote || !Number.isFinite(quote.p)) return null;
  if (period === "1D") return Number.isFinite(quote.chg) ? quote.chg : null;
  const base = period === "1W" ? stock.b?.w1 : period === "1M" ? stock.b?.m1 : null;
  const value = pct(quote.p, base);
  return Number.isFinite(value) ? value : null;
}

const byReturn = (a, b) => (b.ret ?? -Infinity) - (a.ret ?? -Infinity) || a.name.localeCompare(b.name, "ko");

// snapshot: { stocks }, positions: { stocks: [{ id, role, other, product }] }, links: data/links.json
export function buildGroups(snapshot, positions, links, period) {
  const stocks = new Map(snapshot.stocks.map((stock) => [stock.id, stock]));
  const roles = new Map((positions?.stocks || []).map((stock) => [stock.id, stock]));
  return links.groups.map((group) => {
    const overseas = Object.entries(links.overseas)
      .filter(([, ids]) => ids.includes(group.id))
      .map(([id, ids]) => stocks.get(id) && {
        id, name: stockDisplayName(stocks.get(id)), code: id, listing: stockListing(stocks.get(id)), cur: stocks.get(id).cur,
        desc: stocks.get(id).desc || "", primary: ids[0] === group.id,
        ret: periodReturn(stocks.get(id), period), at: stocks.get(id).q?.at || null,
      })
      .filter(Boolean)
      .sort(byReturn);
    const theme = links.domesticTheme?.[group.id];
    // 테마 종목은 주력(theme)과 관련(related) 두 단계다. 관련은 평균에서 빼고 따로 보여 준다.
    const domestic = (theme
      ? theme.map((item) => ({ ...item, tier: item.tier === "related" ? "related" : "theme" }))
      : [...roles.values()]
        .filter((stock) => stock.role === group.id || (stock.other || []).includes(group.id))
        .map((stock) => ({ id: stock.id, product: stock.product, tier: stock.role === group.id ? "core" : "related" })))
      .map((item) => stocks.get(item.id) && {
        ...item, name: stocks.get(item.id).name, code: item.id,
        ret: periodReturn(stocks.get(item.id), period),
      })
      .filter(Boolean)
      .sort((a, b) => (a.tier === "related") - (b.tier === "related") || byReturn(a, b));
    const core = domestic.filter((item) => item.tier !== "related");
    return {
      ...group,
      theme: Boolean(theme),
      overseas,
      domestic,
      overseasAvg: mean(overseas.map((item) => item.ret)),
      domesticAvg: mean((core.length ? core : domestic).map((item) => item.ret)),
      domesticAvgBasis: core.length ? "core" : "related",
    };
  });
}

// 해외 평균이 있는 묶음을 높은 순으로, 해외 비교 대상이 없는 묶음은 끝에 둔다.
export function rankGroups(groups) {
  return [...groups].sort((a, b) =>
    (a.overseasAvg == null) - (b.overseasAvg == null) || (b.overseasAvg ?? 0) - (a.overseasAvg ?? 0));
}

const fold = (value) => String(value ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, "");

// 종목명, 영문명, 티커나 종목코드 일부로 찾는다.
export function stockMatcher(query, stocksById) {
  const needle = fold(query);
  if (!needle) return null;
  return (id) => {
    const stock = stocksById.get(id);
    if (!stock) return false;
    return stockSearchTerms(stock).some((value) => fold(value).includes(needle));
  };
}
