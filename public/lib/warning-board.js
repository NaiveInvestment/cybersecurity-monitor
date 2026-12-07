import { validOfficial, warningActions, warningPriceView, warningSchedule } from "./market-warnings.js";

const severity = { danger: 3, warning: 2, attention: 1 };
const priceOrder = { hit: 0, near: 1, below: 2, partial: 3, unknown: 4 };
const kindDate = now => new Date(now + 9 * 3600000).toISOString().slice(0, 10);
const compareName = (a, b) => a.stock.name.localeCompare(b.stock.name, "ko") || a.stock.id.localeCompare(b.stock.id);

export function priceProximity(row, stock, index, shortHeat, now) {
  const view = warningPriceView(row, stock.q, index, now, shortHeat);
  const prices = view.pending ? row?.prices : view.prices;
  const { nearest, hit, complete } = warningActions(prices, stock.market);
  if (!nearest) return { state: "unknown" };
  const reached = hit.find(rule => rule.cutoffPrice <= prices.close);
  const rule = reached || nearest;
  const remaining = Math.max(0, (rule.cutoffPrice / prices.close - 1) * 100);
  const state = reached ? "hit" : !complete ? "partial" : remaining <= 5 + 1e-9 ? "near" : "below";
  return { state, remaining, complete, basis: prices.date, quote: prices.close, rule,
    intraday: view.intraday && !view.pending, waiting: Boolean(view.pending && prices.date < kindDate(now)) };
}

export function marketWarningBoard(stocks, warnings, indices, shortHeat, now = Date.now()) {
  const today = kindDate(now);
  const verified = validOfficial(warnings, now);
  const active = [], watch = [], waiting = [];
  for (const stock of stocks) {
    if (stock.kind !== "KR") continue;
    const row = warnings?.stocks?.[stock.id];
    const official = verified ? row?.official : null;
    const designations = [...(official?.active || [])].sort((a, b) => severity[b.level] - severity[a.level]);
    const upcoming = official?.upcoming?.[0];
    const first = designations[0];
    const base = { stock, upcoming, officialClose: row?.officialClose };
    if (first) {
      const recent = official.complete ? official.recentRelease : null;
      active.push({ ...base, first, reasons: [...new Set(designations.map(item => item.reason).filter(Boolean))],
        schedule: warningSchedule(first, recent, today) });
    } else if (official?.complete) {
      const heat = shortHeat?.stocks?.[stock.id];
      watch.push({ ...base, proximity: priceProximity(row, stock, indices?.[stock.market]?.q, heat, now) });
    } else {
      waiting.push({ ...base, recheck: official?.recheck || null });
    }
  }
  const decisionDate = entry => entry.first.releaseReview?.date || entry.first.released || "9999-12-31";
  active.sort((a, b) => severity[b.first.level] - severity[a.first.level] ||
    decisionDate(a).localeCompare(decisionDate(b)) || compareName(a, b));
  watch.sort((a, b) => Number(Boolean(b.upcoming)) - Number(Boolean(a.upcoming)) ||
    priceOrder[a.proximity.state] - priceOrder[b.proximity.state] ||
    (a.proximity.remaining ?? Infinity) - (b.proximity.remaining ?? Infinity) || compareName(a, b));
  waiting.sort(compareName);
  return { active, watch, waiting, verified, total: active.length + watch.length + waiting.length };
}
