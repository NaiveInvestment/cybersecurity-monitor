import { freshRegular, kosdaqPriceBelow, kosdaqPriceLevel, validOfficial, warningActions,
  warningPriceView, warningSchedule } from "./market-warnings.js";

const severity = { danger: 3, warning: 2, attention: 1 };
const priceOrder = { hit: 0, near: 1, below: 2, partial: 3, unknown: 4 };
const kindDate = now => new Date(now + 9 * 3600000).toISOString().slice(0, 10);
const compareName = (a, b) => a.stock.name.localeCompare(b.stock.name, "ko") || a.stock.id.localeCompare(b.stock.id);

export function priceDistance(target, reference) {
  return Number.isFinite(target) && Number.isFinite(reference) && target > 0 && reference > 0 ?
    100 * (target / reference - 1) : null;
}

function releasePriceCheck(notice, stock) {
  const decision = notice?.releaseReview?.nextDecision;
  if (!decision || notice.released) return null;
  return { ...decision, source: notice.releaseReview.source,
    price: stock.market === "KOSDAQ" ? kosdaqPriceBelow(decision.below) : null };
}

function haltPrice(previousClose, designationClose, baseClose) {
  return [previousClose, designationClose, baseClose].every(price => Number.isFinite(price) && price > 0) ?
    kosdaqPriceLevel(Math.max(previousClose + 1, designationClose + 1, Math.ceil(baseClose * 140 / 100))) : null;
}

export function firstWarningHaltCheck(row, notice, stock, today) {
  if (!row?.official?.complete || notice?.level !== "warning" || stock.market !== "KOSDAQ") return null;
  const close = row?.officialClose;
  const session = [row?.intraday, row?.nextSession].find(item =>
    item?.tradingSession && item.previousDate === close?.date && item.date >= today);
  const transitions = row?.official?.transitions;
  if (transitions?.halted) return null;
  const preview = transitions?.haltPreview;
  if (preview && notice.released && notice.released <= preview.possibleHaltDate) return null;
  if (preview && close?.date === preview.date && preview.possibleHaltDate >= today) {
    const price = haltPrice(close.previousClose, transitions.designationClose, preview.settledBase);
    if (price && close.close >= price) return { ...preview, price, closeMet: true };
  }
  const published = preview?.date >= today && (!session || session.date === preview.date) ? {
    date: preview.date, possibleHaltDate: preview.possibleHaltDate, source: preview.source,
  } : null;
  const firstDay = close?.date === notice?.effective;
  const designationClose = firstDay ? close?.previousClose : transitions?.designationClose;
  if (notice.releaseReview?.haltPriceRule !== true || !close?.date || close.date < notice.effective ||
      (!firstDay && !transitions?.haltChecked) || !(session?.followingDate > session?.date) ||
      !session.twoSessionsAgo || close.previousDate !== session.twoSessionsAgo ||
      (published && (preview.baseDate !== close.previousDate || preview.possibleHaltDate !== session.followingDate))) return published;
  const price = haltPrice(close.close, designationClose, close.previousClose);
  if (!price) return published;
  return { date: session.date, possibleHaltDate: session.followingDate, price,
    ...(published ? { source: published.source } : {}) };
}

export function dangerHaltCheck(row, notice, stock, today) {
  const preview = row?.official?.transitions?.dangerHaltPreview;
  if (!row?.official?.complete || notice?.level !== "danger" || stock.market !== "KOSDAQ" ||
      !preview || !/^https:\/\/kind\.krx\.co\.kr\/external\/\d{4}\/\d{2}\/\d{2}\/\d{6}\/\d{14}\/70835\.htm$/.test(preview.source)) return null;
  const { baseDate, date, possibleHaltDate, source } = preview;
  if (!(notice.effective <= today && notice.effective <= date && baseDate < date && date < possibleHaltDate) ||
      possibleHaltDate < today || (notice.released && notice.released <= possibleHaltDate)) return null;
  const close = row.officialClose;
  const result = { date, possibleHaltDate, source, additional: true };
  if (close?.date === date) {
    if (close.previousDate !== baseDate || !Number.isSafeInteger(close.close) ||
        !Number.isSafeInteger(close.previousClose) || close.previousClose <= 0 || close.close <= close.previousClose) return null;
    return { ...result, price: kosdaqPriceLevel(close.previousClose + 1), closeMet: true };
  }
  if (date < today) return null;
  const session = [row.intraday, row.nextSession].find(item => item?.tradingSession &&
    item.date === date && item.previousDate === baseDate && item.followingDate === possibleHaltDate);
  if (!session || close?.date !== baseDate || !Number.isSafeInteger(close.close) || close.close <= 0) return result;
  return { ...result, price: kosdaqPriceLevel(close.close + 1) };
}

export function escalationPrice(row, stock, stage, heat, today) {
  if (!row?.official?.complete || stock.market !== "KOSDAQ") return null;
  const lastClose = row.officialClose;
  const session = [row.intraday, row.nextSession].find(item => item?.tradingSession &&
    item.date >= today && item.previousDate === lastClose?.date);
  const preview = row.official.transitions?.[stage + "Preview"];
  if (!session) return preview?.until >= today ?
    { source: preview.source, ...(preview.effective >= today ? { date: preview.effective } : {}) } : null;
  const official = preview?.effective <= session.date && preview.until >= session.date ? preview : null;
  if (stage === "danger" && !official && session.warningDay > 0 && session.warningDay < 3) {
    return { awaitingWindow: true };
  }
  const nextHeat = heat?.closed?.date === session.previousDate && heat.closed.close === lastClose.close ? heat.closed : null;
  const currentHeat = heat?.live?.date === session.date ? heat.live : null;
  const anchors = nextHeat?.nextAlertBases ?? currentHeat?.alertBases;
  const sameClose = session.previousClose === lastClose.close;
  const high = nextHeat?.nextHigh14 ?? currentHeat?.high14 ?? (sameClose ? session.high14 : null);
  const rules = official ? official.rules : [
    { days: 3, percent: stage === "danger" ? 45 : 100 },
    { days: 5, percent: 60 },
    { days: 15, percent: 100 },
  ];
  const joint = stage === "danger" && official?.withHalt === true ? { withHalt: true } : {};
  const prices = rules.flatMap(({ days, percent, multiple }) => {
    if (stage === "danger" && !official && !(session.warningDay >= days)) return [];
    const basis = session.checks.find(rule => rule.days === days && rule.multiple);
    const anchor = anchors?.[days];
    const close = basis?.baseDate && anchor?.date === basis.baseDate ? anchor.close : sameClose ? basis?.prior : null;
    if (!(close > 0) || !(high > 0)) return [];
    const price = kosdaqPriceLevel(Math.max(high, Math.ceil(close * (100 + percent) / 100)));
    return [{ date: session.date, price, days, percent, multiple, source: official?.source ?? null, ...joint }];
  });
  return prices.sort((a, b) => a.price - b.price)[0] ??
    (official ? { date: session.date, source: official.source, ...joint } : null);
}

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
    const officialClose = row?.officialClose;
    const live = freshRegular(stock.q, now);
    const comparison = live ? { price: stock.q.p, live } : { price: officialClose?.close, date: officialClose?.date };
    const upperLimit = official?.upperLimit?.date === today ? official.upperLimit : null;
    const base = { stock, upcoming, officialClose, comparison, upperLimit };
    const heat = shortHeat?.stocks?.[stock.id];
    if (first) {
      const recent = official.complete ? official.recentRelease : null;
      active.push({ ...base, first, reasons: [...new Set(designations.map(item => item.reason).filter(Boolean))],
        releaseCheck: official.complete ? releasePriceCheck(first, stock) : null,
        haltCheck: first.level === "danger" ? dangerHaltCheck(row, first, stock, today) :
          firstWarningHaltCheck(row, first, stock, today),
        escalation: first.level === "warning" ? escalationPrice(row, stock, "danger", heat, today) :
          first.level === "attention" ? escalationPrice(row, stock, "warning", heat, today) : null,
        escalationStage: first.level === "warning" ? "danger" : "warning",
        schedule: warningSchedule(first, recent, today) });
    } else if (official?.complete) {
      watch.push({ ...base, proximity: priceProximity(row, stock, indices?.[stock.market]?.q, heat, now),
        escalation: escalationPrice(row, stock, "warning", heat, today), escalationStage: "warning" });
    } else {
      waiting.push({ ...base, recheck: official?.recheck || null });
    }
  }
  const decisionDate = entry => entry.first.releaseReview?.date || entry.first.released || "9999-12-31";
  active.sort((a, b) => severity[b.first.level] - severity[a.first.level] ||
    decisionDate(a).localeCompare(decisionDate(b)) || compareName(a, b));
  watch.sort((a, b) => Number(Boolean(b.upcoming || b.escalation?.source)) - Number(Boolean(a.upcoming || a.escalation?.source)) ||
    priceOrder[a.proximity.state] - priceOrder[b.proximity.state] ||
    (a.proximity.remaining ?? Infinity) - (b.proximity.remaining ?? Infinity) || compareName(a, b));
  waiting.sort(compareName);
  return { active, watch, waiting, verified, total: active.length + watch.length + waiting.length };
}
