import { esc, fmtPct } from "../common.js";

const levels = { danger: "투자위험", warning: "투자경고", attention: "투자주의" };
const reasons = {
  quick: "초단기 급등", short: "단기 급등", medium: "중장기 급등",
  shortAccounts: "단기상승과 계좌 요건", mediumAccounts: "중장기상승과 계좌 요건",
};
const monitorGap = 0.05;
const referenceDayMs = 86400000;
const won = number => Number.isFinite(number) ? Math.round(number).toLocaleString("ko-KR") + "원" : "자료 없음";
const localDay = now => new Date(now + 9 * 3600000).toISOString().slice(0, 10);
const timeLabel = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const dateLabel = day => day ? `${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일` : "";
const gap = (price, target) => 100 * (target - price) / price;
const change = (price, base) => 100 * (price - base) / base;
const usablePrice = value => Number.isFinite(value) && value > 0;
const overheatLink = "https://kind.krx.co.kr/external/2026/06/18/000721/20260618001566/70724.htm";
const quoteSteps = [[2000, 1], [5000, 5], [20000, 10], [50000, 50], [200000, 100], [500000, 500], [Infinity, 1000]];

export function kosdaqPriceLevel(value) {
  if (!usablePrice(value)) return null;
  const [, step] = quoteSteps.find(([ceiling]) => value < ceiling);
  return Math.ceil(value / step) * step;
}

export function kosdaqPriceBelow(value) {
  if (!usablePrice(value) || value <= 1) return null;
  const lower = Math.ceil(value) - 1;
  const [, step] = quoteSteps.find(([ceiling]) => lower < ceiling);
  return Math.floor(lower / step) * step;
}

export function freshRegular(quote, now) {
  const at = Date.parse(quote?.at);
  if (quote?.nxt || quote?.st !== "OPEN" || !usablePrice(quote.p) || !Number.isFinite(at) ||
      now - at > 180000 || at > now + 5000 || localDay(at) !== localDay(now)) return false;
  const time = value => new Date(value + 9 * 3600000).toISOString().slice(11, 16);
  return time(at) >= "09:00" && time(now) < "15:30";
}

function evaluateWarningRule(rule, close, override, index) {
  const baseDate = override?.date || rule.baseDate;
  const prior = override?.close || rule.prior;
  if (!usablePrice(prior)) return { ...rule, result: null };
  const result = change(close, prior);
  const indexReturn = rule.multiple && baseDate === rule.baseDate && usablePrice(rule.baseIndex) && index
    ? change(index, rule.baseIndex) : baseDate === rule.baseDate ? rule.indexReturn ?? null : null;
  return { ...rule, prior, baseDate, result, indexReturn,
    indexPass: indexReturn === null ? null : result >= indexReturn * rule.multiple,
    cutoffPrice: Math.ceil(prior * (100 + rule.threshold) / 100),
    pricePass: close * 100 >= prior * (100 + rule.threshold) };
}

function annualComparison(close, base, indexReturn) {
  if (!usablePrice(close) || !usablePrice(base) || !Number.isFinite(indexReturn)) return null;
  const stockReturn = change(close, base);
  return { stockReturn, indexReturn, excess: stockReturn - indexReturn,
    cutoffPrice: Math.ceil(base * (300 + indexReturn) / 100) };
}

export function warningPriceView(row, quote, indexQuote, now = Date.now(), snapshot = null) {
  const liveQuote = freshRegular(quote, now);
  const today = localDay(now);
  const basis = row?.nextSession?.date === today ? row.nextSession : row?.intraday;
  const intraday = Boolean(liveQuote && basis?.date === today);
  const closed = snapshot?.closed;
  const settled = row?.prices;
  const recentClose = !intraday && usablePrice(closed?.close) && closed.date <= today && closed.date >= (settled?.date || "");
  const close = intraday ? quote.p : closed?.close;
  const aggregate = intraday && snapshot?.live?.date === today ? snapshot.live : recentClose ? closed : null;
  const previous = basis?.date === today && basis.previousDate === closed?.date ? closed : null;
  const anchors = aggregate?.alertBases ?? (intraday ? previous?.nextAlertBases : null);
  if (!intraday && basis?.date === today && basis.tradingSession && closed?.date !== today) {
    const checks = basis.checks.map(rule => {
      const anchor = previous?.nextAlertBases?.[rule.days];
      const prior = anchor?.date && anchor.date === rule.baseDate ? anchor.close : null;
      return { ...rule, prior, cutoffPrice: usablePrice(prior) ? Math.ceil(prior * (100 + rule.threshold) / 100) : null,
        result: null, pricePass: null, indexReturn: null };
    });
    const indexAt = Date.parse(indexQuote?.at);
    const year = basis.annual;
    const base = previous?.annualBases?.[year?.baseDate];
    const indexKnown = usablePrice(indexQuote?.p) && Number.isFinite(indexAt) && localDay(indexAt) === today &&
      ((indexQuote.st === "PREOPEN" && timeLabel.format(now) < "09:00") || freshRegular(indexQuote, now) || indexQuote.st === "CLOSE");
    const annual = year && usablePrice(base) && usablePrice(year.baseIndex) && indexKnown ?
      { cutoffPrice: Math.ceil(base * (2 + indexQuote.p / year.baseIndex)), estimated: indexQuote.st !== "CLOSE" } : null;
    return { pending: true, activeBasis: basis, intraday: false, liveQuote: false,
      previousDate: basis.previousDate, previousClose: previous?.close,
      prices: { date: today, close: null, checks, annual, high15: previous?.nextHigh14 ?? null, overheat: basis.overheat } };
  }
  if (!intraday && !(recentClose && basis?.date === closed.date)) {
    if (!recentClose || settled?.date !== closed.date) {
      const definitions = basis?.checks || settled?.checks;
      if (recentClose && anchors && definitions) {
        const checks = definitions.map(({ id, days, threshold, multiple }) =>
          evaluateWarningRule({ id, days, threshold, multiple }, close, anchors[days]));
        return { prices: { date: closed.date, close, checks, annual: null,
          high15: closed.high14 == null ? null : Math.max(close, closed.high14) },
        priorHigh14: closed.high14, intraday: false, liveQuote, kiwoomClose: true };
      }
      return { prices: settled, intraday: false, liveQuote };
    }
    const annual = settled.annual;
    const base = closed.annualBases?.[annual?.baseDate];
    return { prices: { ...settled, close,
      high15: aggregate?.high14 == null ? Math.max(close, settled.high15 || 0) : Math.max(close, aggregate.high14),
      checks: settled.checks.map(rule => evaluateWarningRule(rule, close, anchors?.[rule.days])),
      annual: annualComparison(close, base, annual?.indexReturn) },
    priorHigh14: aggregate?.high14, intraday: false, liveQuote, kiwoomClose: true };
  }
  const indexAt = Date.parse(indexQuote?.at);
  const validIndex = intraday ? freshRegular(indexQuote, now) :
    indexQuote?.st === "CLOSE" && Number.isFinite(indexAt) && localDay(indexAt) === basis.date;
  const index = validIndex ? indexQuote.p : null;
  const checks = basis.checks.map(rule => {
    const anchor = anchors?.[rule.days] ?? previous?.nextAlertBases?.[rule.days];
    if (basis.tradingSession && (!usablePrice(anchor?.close) || anchor.date !== rule.baseDate)) {
      return { ...rule, prior: null, result: null, pricePass: null, cutoffPrice: null, indexReturn: null };
    }
    return evaluateWarningRule(rule, close, anchor, index);
  });
  const year = basis.annual;
  const yearClose = aggregate?.annualBases?.[year?.baseDate] ?? previous?.annualBases?.[year?.baseDate] ??
    (basis.tradingSession ? null : year?.baseClose);
  const settledIndex = !intraday && settled?.date === basis.date && settled.annual?.baseDate === year?.baseDate
    ? settled.annual?.indexReturn : null;
  const indexReturn = year && index ? change(index, year.baseIndex) : settledIndex;
  const annual = annualComparison(close, yearClose, indexReturn);
  const high14 = aggregate?.high14 ?? previous?.nextHigh14 ?? (basis.tradingSession ? null : basis.high14);
  return { activeBasis: basis, prices: { date: basis.date, close, high15: high14 == null ? null : Math.max(close, high14),
    checks, annual, overheat: basis.overheat }, priorHigh14: high14, intraday, liveQuote,
    kiwoomClose: !intraday };
}

function noticeLabel(row) {
  if (row.level !== "attention") return levels[row.level];
  if (/지정해제.*재지정/.test(row.reason)) return "재지정 예고";
  if (/투자경고\s*(?:종목\s*)?지정\s*예고/.test(row.reason)) return "경고 예고";
  if (/투자위험\s*(?:종목\s*)?지정\s*예고/.test(row.reason)) return "위험 예고";
  return levels.attention;
}

export function validOfficial(feed, now = Date.now()) {
  const age = now - Date.parse(feed?.officialCheckedAt ?? feed?.checkedAt);
  return age >= -60000 && age <= 12 * 3600000 && feed.officialDate === localDay(now);
}

function announcedStep(notice) {
  const label = noticeLabel(notice);
  if (label === "재지정 예고") return "투자경고 재지정예고";
  if (/투자위험.*예고/.test(notice.reason || "")) return "투자위험 지정예고";
  if (/투자경고.*예고/.test(notice.reason || "")) return "투자경고 지정예고";
  return "";
}

export function marketWarningBadge(feed, id, now = Date.now(), quote = null, index = null, snapshot = null, market = "KOSDAQ") {
  const row = feed?.stocks?.[id];
  const official = row?.official;
  const unknown = { label: "공시 미확인", detail: "", tone: "unknown", rank: 1, hint: "KRX 지정 현황 확인 중" };
  if (!validOfficial(feed, now) || !official) return unknown;
  const activeRows = official.active || [];
  const active = activeRows[0];
  const upcoming = official.upcoming?.[0];
  const activeStep = activeRows.map(announcedStep).find(Boolean) || "";
  const label = active ? `${levels[active.level]} 지정 중` : official.complete ? "현재 미지정" : unknown.label;
  const badge = { label, tone: active?.level || "quiet", detail: "", rank: { danger: 90, warning: 80, attention: 60 }[active?.level] || 0,
    hint: active ? `KRX ${active.effective} 지정 / ${active.reason || label}` : official.complete ? "현재 KRX 시장경보 미지정" : unknown.hint };
  if (upcoming) {
    const upcomingStep = official.upcoming.filter(n => n.effective === upcoming.effective).map(announcedStep).find(Boolean);
    return { ...badge, rank: Math.max(badge.rank, 55), detail: `${levels[upcoming.level]} 지정 예정`,
      hint: `${badge.hint} / ${upcoming.effective} ${levels[upcoming.level]} 적용 예정${upcomingStep ? " / " + upcomingStep : ""}` };
  }
  if (official.recheck && !official.complete) return { ...badge, detail: `${official.recheck} 공시 확인 중`, rank: Math.max(badge.rank, 30) };
  const watch = official.monitoring;
  const day = localDay(now);
  const monitoring = official.complete && watch && watch.effective <= day && day <= watch.end;
  const announced = activeStep || (monitoring ? "투자경고 지정예고" : "");
  if (announced) {
    badge.detail = announced;
    badge.rank = Math.max(65, badge.rank);
    badge.hint += ` / ${announced}${monitoring ? " / 판단 기한 " + watch.end : ""}`;
  }
  if ((!active && !official.complete) || active?.level === "danger") return active ? badge : unknown;
  if (active?.level === "warning" || (announced && !(monitoring && watch.rules.length))) return badge;

  const view = warningPriceView(row, quote, index, now, snapshot);
  const prices = view.prices;
  if (view.pending || !(view.intraday || view.kiwoomClose) || prices?.date !== day || !usablePrice(prices.close)) {
    badge.hint += " / 당일 KRX 비교 시세 확인 중";
    return badge;
  }
  // Only price-based rapid-rise routes. The exchange decides the actual designation.
  const ids = ["quick", "short", "medium"];
  const observed = view.intraday ? snapshot?.live?.date === day ? snapshot.live.alertBases :
    snapshot?.closed?.date === view.activeBasis?.previousDate ? snapshot?.closed?.nextAlertBases : null :
    snapshot?.closed?.date === day ? snapshot.closed.alertBases : null;
  const valid = prices.checks.filter(r => ids.includes(r.id) && usablePrice(r.cutoffPrice) && Number.isFinite(r.result)
    && usablePrice(observed?.[r.days]?.close) && observed[r.days].date === r.baseDate);
  const routes = announced ? watch.rules : valid.map(r => ({ id: r.id, high: false }));
  const levelsToCheck = routes.flatMap(route => {
    const rule = valid.find(r => r.id === route.id);
    if (!rule || (route.high && !usablePrice(view.priorHigh14))) return [];
    const cutoff = Math.max(rule.cutoffPrice, route.high ? view.priorHigh14 : 0);
    const target = market === "KOSDAQ" ? kosdaqPriceLevel(cutoff) : cutoff;
    return [{ rule, target, high: route.high }];
  });
  if (announced && levelsToCheck.length !== routes.length) return badge;
  const hit = levelsToCheck.filter(r => r.target <= prices.close).sort((a,b) => b.target - a.target)[0];
  const closest = hit || levelsToCheck.sort((a,b) => a.target - b.target)[0];
  if (!closest) return badge;
  const difference = closest.target - prices.close;
  if (!hit && difference > prices.close * monitorGap) return badge;
  const pct = gap(prices.close, closest.target).toFixed(2);
  const detail = announced || (active ? "투자경고 예고 후보" : "투자주의 후보");
  const progress = hit
    ? closest.high ? `${won(closest.target)} 가격 기준 도달` : `${closest.rule.days}거래일 +${closest.rule.threshold}% 도달`
    : `${won(closest.target)}까지 ${pct}% 남음`;
  const basis = `${prices.date} KRX ${view.intraday ? "장중" : "종가"} ${won(prices.close)}`;
  const condition = `${closest.rule.days}거래일 +${closest.rule.threshold}%${closest.high ? ", 최근 15거래일 최고 종가 요건 포함" : ""}`;
  return { ...badge, detail, progress, priceState: hit ? "도달" : "근접", tone: active?.level || "price", rank: Math.max(badge.rank, hit ? 46 : 40),
    hint: `${badge.hint} / ${basis} / ${condition}, 기준 ${won(closest.target)} / ${hit ? "가격 요건 도달" : won(difference) + " (" + pct + "%) 남음"} / 실제 지정은 추가 요건과 KRX 공시로 확인` };
}

export function compactMarketWarning(badge) {
  if (badge.detail === "투자주의 후보") return `주의 후보 ${badge.priceState}`;
  const current = badge.label.replace(" 지정 중", "").replace("현재 ", "");
  if (!badge.detail) return current;
  if (badge.detail.endsWith("공시 확인 중")) return current === "공시 미확인" ? "공시 확인 중" : current;
  const next = badge.detail.replace(/^투자/, "").replace(" 지정예고", "예고").replace(" 지정 예정", "예정");
  if (!badge.label.endsWith(" 지정 중")) return next;
  if (next === "경고 재지정예고") return `${current.slice(2)}/재예고`;
  if (next === "경고 예고 후보") return `${current.slice(2)}/예고후보`;
  return `${current.slice(2)}/${next}`;
}

function approvalLine(row) {
  const until = row.released ? ` / 해제 ${esc(row.released)}` : "";
  const why = row.reason ? ` / ${esc(row.reason)}` : "";
  return `<li><strong>${esc(levels[row.level])}</strong> ${esc(row.effective)}${until}${why}</li>`;
}

export function warningActions(prices, market) {
  if (!prices || !usablePrice(prices.close)) return { nearest: null, hit: [], additional: [], complete: false };
  const candidates = prices.checks.map(rule => ({ ...rule, passed: rule.pricePass,
    text: `${rule.days}거래일 +${rule.threshold}%`, accounts: !rule.multiple }));
  if (prices.annual) candidates.push({ ...prices.annual, passed: prices.annual.excess >= 200,
    text: "1년 지수 대비 +200%p", accounts: true });
  const available = candidates.filter(rule => usablePrice(rule.cutoffPrice)).map(rule => ({
    ...rule, cutoffPrice: market === "KOSDAQ" ? kosdaqPriceLevel(rule.cutoffPrice) : rule.cutoffPrice,
  }));
  available.sort((a, b) => Math.abs(a.cutoffPrice - prices.close) - Math.abs(b.cutoffPrice - prices.close));
  const direct = available.filter(rule => !rule.accounts);
  return { nearest: direct[0], hit: direct.filter(rule => rule.passed),
    additional: available.filter(rule => rule.accounts && rule.passed), complete: direct.length === 3 };
}

export function nextWarningPrice(rule, anchor, market) {
  if (!usablePrice(anchor?.close)) return null;
  const target = Math.ceil(anchor.close * (100 + rule.threshold) / 100);
  return market === "KOSDAQ" ? kosdaqPriceLevel(target) : target;
}

function warningEstimate(view, market, official, snapshot) {
  const { prices, intraday, pending } = view;
  const { nearest, hit, complete } = warningActions(prices, market);
  const status = pending ? ["unknown", "정규장 종가 대기"] : hit.length ? ["pending", "급등 예고 가격 도달"] :
    complete ? ["miss", "급등 예고 가격 미달"] : ["unknown", "가격 자료 부족"];
  const calculation = intraday ? snapshot?.live : snapshot?.closed;
  const next = calculation?.date === prices?.date ? calculation?.nextAlertBases : null;
  const history = official?.officialDate === prices?.date && official.complete ? official.attentionHistory : null;
  const repeatDays = Array.isArray(history) ? new Set(history.map(item => item.effective)).size : null;
  const repeat = repeatDays === null ? "주의 이력 5일 필요" : repeatDays < 5
    ? `주의 이력 ${repeatDays}/5일 미달` : `주의 이력 ${repeatDays}일, 인정 일수 확인`;
  const applicable = prices?.checks.map(rule => ({ ...rule, text: `${rule.days}거래일 +${rule.threshold}%`,
    other: rule.multiple ? "급등 유형" : "계좌 집중 확인 불가" })) || [];
  const repeatRule = applicable.find(rule => rule.id === "mediumAccounts");
  if (repeatRule) applicable.push({ ...repeatRule, id: "repeat", other: repeat });
  applicable.push({ id: "annual", text: "1년 지수 대비 +200%p", cutoffPrice: prices?.annual?.cutoffPrice,
    pricePass: prices?.annual?.excess >= 200, other: "계좌 집중 확인 불가" });
  const lines = applicable.map(rule => {
    const cutoff = market === "KOSDAQ" ? kosdaqPriceLevel(rule.cutoffPrice) : rule.cutoffPrice;
    const anchor = next?.[rule.days];
    const nextCutoff = nextWarningPrice(rule, anchor, market);
    const priceState = pending && usablePrice(cutoff) ? ["unknown", rule.id === "annual" && prices.annual.estimated ? "지수 기준 추정" : "종가 대기"] : !usablePrice(cutoff) ? ["unknown", "자료 대기"] :
      rule.pricePass ? ["pending", "가격 충족"] : ["miss", "가격 미달"];
    return `<tr${rule.id === nearest?.id ? ' class="nearest-trigger"' : ""}>
      <th scope="row">${rule.text}${rule.id === "repeat" ? "<small>반복 지정 유형</small>" : ""}</th>
      <td>${usablePrice(cutoff) ? `<strong>${won(cutoff)}</strong>` : "–"}
        <span class="warning-result is-${priceState[0]}">${priceState[1]}</span></td>
      <td>${pending ? (rule.baseDate ? dateLabel(rule.baseDate) + " 종가" : rule.id === "annual" && view.activeBasis.annual ? esc(view.activeBasis.annual.baseDate) + " 종가" : "–") : nextCutoff ? `<strong>${won(nextCutoff)}</strong><small>${dateLabel(anchor.date)} 비교</small>` :
        rule.id === "annual" ? "<small>다음 지수 종가 필요</small>" : "–"}</td>
      <td>${rule.other}</td>
    </tr>`;
  }).join("");
  return `<li class="warning-action warning-estimate">
    <div><h3>투자경고 예고 요건 추정</h3></div>
    <span class="warning-result is-${status[0]} warning-estimate-status">${status[1]}</span>
    <div class="warning-trigger-wrap"><table class="warning-triggers" aria-label="거래일별 투자경고 예고 가격 요건">
      <thead><tr><th scope="col">요건</th><th scope="col">${prices?.date ? dateLabel(prices.date) : "비교일"} 기준가</th>
        <th scope="col">${pending ? "비교 기준일" : "다음 거래일"}</th><th scope="col">추가 조건</th></tr></thead>
      <tbody>${lines}</tbody>
    </table></div>
    <p class="warning-action-note">기준 충족 여부는 해당 거래일의 KRX 종가로 판단합니다.
      예고가 공시되면 다음 거래일에 투자주의가 적용됩니다.</p>
  </li>`;
}

export function shortHeatView(view, quote, snapshot, now = Date.now()) {
  const today = localDay(now);
  const age = now - Date.parse(snapshot?.checkedAt);
  if (freshRegular(quote, now) && snapshot?.live?.date === today && age >= -60000 && age <= 12 * 60000) {
    return { ...snapshot.live, close: quote.p, at: snapshot.checkedAt, live: true };
  }
  const closed = snapshot?.closed;
  if (view.activeBasis?.date === today && closed?.date !== today) {
    const previous = closed?.date === view.activeBasis.previousDate ? closed : null;
    return { date: today, close: view.intraday ? view.prices.close : null,
      averageClose: previous?.nextAverageClose,
      pending: true, live: view.intraday };
  }
  const daysAgo = Date.parse(today) - Date.parse(closed?.date);
  if (daysAgo >= 0 && daysAgo <= 7 * referenceDayMs) return closed;
  const overheat = view.prices?.overheat;
  return { date: view.prices?.date, close: view.prices?.close, averageClose: overheat?.average,
    live: view.intraday };
}

function shortHeatRow(label, value, threshold, current, minimum) {
  const status = !Number.isFinite(value) ? ["unknown", "자료 없음"] :
    value >= threshold ? ["pass", "충족"] : ["miss", "미충족"];
  return `<tr><th scope="row">${label}</th><td>${current}</td><td>${minimum}</td>
    <td><span class="short-heat-result is-${status[0]}">${status[1]}</span></td></tr>`;
}

function multiple(value, threshold) {
  if (!Number.isFinite(value)) return "—";
  if (value < threshold && Number(value.toFixed(2)) >= threshold) return `&lt; ${threshold}배`;
  return `${value.toFixed(2)}배`;
}

function renderShortHeat(view, quote, market, snapshot) {
  const data = shortHeatView(view, quote, snapshot);
  const cutoff = usablePrice(data.averageClose) ? Math.ceil(data.averageClose * 13 / 10) : null;
  const level = market === "KOSDAQ" ? kosdaqPriceLevel(cutoff) : cutoff;
  const at = Date.parse(data.at);
  const asOf = data.pending ? `${dateLabel(data.date)} 기준 / 정규장 지표 대기` : Number.isFinite(at) ? `장중 추정, 지표 ${timeLabel.format(at)}` :
    data.date ? `${dateLabel(data.date)} ${data.live ? "장중 추정" : "정규장 종가 기준"}` : "조회 대기";
  const price = usablePrice(data.close) && level ? data.close : null;
  const indicators = [[price, level], [data.turnover, 6], [data.volatility, 1.5]];
  const known = indicators.filter(([value]) => Number.isFinite(value));
  const passed = known.filter(([value, target]) => value >= target).length;
  const status = known.length > passed ? ["miss", "단기과열 지표 미달"] : passed === 3
    ? ["pending", "3개 지표 도달, 예고 확인 필요"] : ["unknown", "지표 확인 대기"];
  return `<li class="warning-action short-heat">
    <div><h3>단기과열 / 30분 단일가</h3></div>
    <span class="short-heat-as-of">${asOf}</span>
    <div class="short-heat-overall"><strong class="warning-result is-${status[0]}">${status[1]}</strong>
      ${known.length === 3 && passed < 3 ? `<span>3개 중 ${passed}개 도달</span>` : ""}</div>
    <table aria-label="단기과열 세 가지 요건">
      <thead><tr><th scope="col">요건</th><th scope="col">계산값</th><th scope="col">기준</th><th scope="col">지표 판정</th></tr></thead>
      <tbody>
        ${shortHeatRow("주가", price, level, usablePrice(data.close) ? won(data.close) : "—", level ? won(level) + " 이상" : "—")}
        ${shortHeatRow("거래회전율", data.turnover, 6, multiple(data.turnover, 6), "6.00배 이상")}
        ${shortHeatRow("일중 변동성", data.volatility, 1.5, multiple(data.volatility, 1.5), "1.50배 이상")}
      </tbody>
    </table>
    <p class="warning-action-note">주가는 직전 40거래일 평균 종가의 130%, 나머지는 최근 2거래일 평균을 직전 40거래일 평균과 비교합니다. 실제 지정에는 세 요건 충족과 함께 예고 이력과 종가 상승 요건도 적용됩니다.</p>
  </li>`;
}

function renderPriceOverview(view, quote, market, shortHeat, official) {
  const { prices, intraday, liveQuote } = view;
  const source = quote?.nxt ? "NXT 프리마켓" : quote?.src === "kiwoom" ? "키움" :
    quote?.src === "naver" ? "네이버 금융" : "종목표 시세";
  const previousQuote = view.pending && !quote?.nxt && quote?.st === "PREOPEN";
  const timing = previousQuote ? "장전 수신" : liveQuote ? (quote.src === "kiwoom" ? "실시간" : "장중") : "최근 체결";
  const at = Date.parse(quote?.at);
  const quoteInfo = Number.isFinite(at)
    ? `${source} ${timing} <time datetime="${esc(quote.at)}">${dateLabel(localDay(at))} ${timeLabel.format(at)}</time>`
    : "시세 수신 대기";
  const today = localDay(Date.now());
  const quoteDate = Number.isFinite(at) ? localDay(at) : null;
  const priorClose = prices && prices.date < today && quoteDate === today;
  const basis = view.pending ? `<strong>${dateLabel(prices.date)} 거래일 기준</strong> / ${dateLabel(view.previousDate)} 종가 ${won(view.previousClose)}` : intraday ? `${dateLabel(prices.date)} 거래일 기준 / 현재가를 정규장 종가로 가정` : prices
    ? `${priorClose ? "오늘 종가 계산 대기 / " : ""}${dateLabel(prices.date)} ${view.kiwoomClose ? "키움 " : ""}비교 종가 <strong>${won(prices.close)}</strong>`
    : "예고 요건 비교 자료 없음";
  return `<section class="warning-quote" aria-label="현재가">
    <div><span>${previousQuote ? "장전 시세" : "현재가"}</span><strong>${won(quote?.p)}</strong></div>
    <p>${quoteInfo}</p>
  </section>
  <section class="warning-comparison" aria-label="시장경보와 단기과열 요건">
    <p class="warning-basis">${basis}</p>
    <ul>
      ${warningEstimate(view, market, official, shortHeat)}
      ${renderShortHeat(view, quote, market, shortHeat)}
    </ul>
  </section>`;
}

function priceTable(prices, intraday, pending) {
  if (!prices) return "<p>비교할 거래일 종가가 부족합니다.</p>";
  const close = prices.close;
  const high = prices.high15 == null ? "확인 불가" : `${won(prices.high15)}${close >= prices.high15 ? " (최고가)" : ""}`;
  const target = value => value == null ? "—" : `${won(value)}${usablePrice(close) && value > close ?
    `<span class="warning-muted">필요 ${fmtPct(gap(close, value), 2)}</span>` : ""}`;
  const lines = prices.checks.map(check => {
    const change = check.result === null ? "자료 없음" : fmtPct(check.result, 2);
    const index = check.multiple ? (check.indexReturn == null ? "자료 없음" :
      `${fmtPct(check.indexReturn, 2)} × ${check.multiple}배 / ${check.indexPass ? "충족" : "미충족"}`) : "계좌 자료 필요";
    return `<tr><th scope="row">${reasons[check.id]}<span>${check.days}거래일 +${check.threshold}%</span></th>
      <td>${change}</td><td title="${esc(check.baseDate || "")}">${target(check.cutoffPrice)}</td><td>${index}</td></tr>`;
  }).join("");
  const annual = prices.annual;
  const annualPrice = Number.isFinite(annual?.excess) ? fmtPct(annual.excess, 2).replace("%", "%p") : "자료 없음";
  const annualHint = Number.isFinite(annual?.excess) ? `종목 ${fmtPct(annual.stockReturn, 2)}, 지수 ${fmtPct(annual.indexReturn, 2)}` : "시장지수 대비";
  const heading = pending ? `${dateLabel(prices.date)} 정규장 종가 대기 / 직전 14거래일 최고 종가 ${won(prices.high15)}` :
    `${esc(prices.date)} ${intraday ? "현재가를 종가로 가정" : "정규장 수정종가"} <strong>${won(close)}</strong>
    / 최근 15거래일 ${intraday ? "비교 최고가" : "최고 종가"} ${high}`;
  return `<p>${heading}</p>
    <div class="warning-table-wrap"><table class="warning-rules">
      <thead><tr><th scope="col">요건 유형</th><th scope="col">종목 상승률</th><th scope="col">산술 기준가</th><th scope="col">지수 / 계좌</th></tr></thead>
      <tbody>${lines}
        <tr><th scope="row">초장기상승<span>1년 초과수익 +200%p</span></th><td title="${annualHint}">${annualPrice}</td><td>${target(annual?.cutoffPrice)}</td><td>계좌 자료 필요</td></tr>
      </tbody>
    </table></div>`;
}

const kindLink = "https://kind.krx.co.kr/investwarn/investattentwarnrisky.do?method=investattentwarnriskyMain";
const releaseSource = /^https:\/\/kind\.krx\.co\.kr\/external\//;

export function warningSchedule(notice, recentRelease, today) {
  const fields = [];
  const add = (label, date, text = null) => fields.push({ label, date, text });
  if (notice?.level === "attention") {
    add("지정 기간", notice.effective, "1거래일");
    if (recentRelease?.released === notice.effective) add("확정 해제일", recentRelease.released, levels[recentRelease.level]);
    return { fields };
  }
  if (!notice) {
    if (recentRelease) add("최근 해제일", recentRelease.released, levels[recentRelease.level]);
    return { fields };
  }
  add("지정일", notice.effective);
  if (notice.released) {
    add("확정 해제일", notice.released);
    return { fields };
  }
  const review = notice.releaseReview;
  const source = releaseSource.test(review?.source || "") ? review.source : null;
  if (!review?.date || !source) {
    add("해제일", null, "공시 대기");
    return { fields };
  }
  add("최초 해제 판단일", review.date);
  if (review.firstPossible && review.date >= today) {
    add("해제 가능일", review.firstPossible);
    return { fields, source, note: "종가로 판단. 미충족 시 순연, 거래정지 시 변경." };
  }
  add("해제일", null, "공시 대기");
  return { fields, source, note: review.date < today ? "최초 판단일이 지났습니다." : "" };
}

function renderWarningSchedule(notice, recentRelease, today) {
  const { fields, source, note } = warningSchedule(notice, recentRelease, today);
  if (!fields.length) return "";
  const rows = fields.map(({ label, date, text }) => `
    <div><dt>${esc(label)}</dt><dd>${date ? `<time datetime="${esc(date)}">${esc(date)}</time>` : ""}
      ${text ? `<span>${esc(text)}</span>` : ""}</dd></div>`).join("");
  return `<dl class="warning-dates">${rows}</dl>${source || note ? `
    <div class="warning-date-note">${note ? `<p>${esc(note)}</p>` : ""}
      ${source ? `<a href="${esc(source)}" target="_blank" rel="noopener noreferrer">지정 공시 원문 ↗</a>` : ""}</div>` : ""}`;
}

export function bindMarketWarnings(dialog) {
  dialog.querySelector("[data-warning-close]").addEventListener("click", () => dialog.close());
}

export function updateMarketWarningPrices(dialog, feed, stock, quote, indexQuote, shortHeat) {
  const row = feed?.stocks?.[stock.id];
  const now = Date.now();
  const view = warningPriceView(row, quote, indexQuote, now, shortHeat);
  const badge = marketWarningBadge(feed, stock.id, now, quote, indexQuote, shortHeat, stock.market);
  for (const [selector, content] of [
    [".warning-signal", badge.detail ? `<strong>${esc(badge.detail)}</strong><p>${esc(badge.hint)}</p>` : ""],
    [".warning-overview", renderPriceOverview(view, quote, stock.market, shortHeat,
      validOfficial(feed) ? { ...row?.official, officialDate: feed.officialDate } : null)],
    [".warning-rule-data", priceTable(view.prices, view.intraday, view.pending)],
  ]) {
    const container = dialog.querySelector(selector);
    if (container && container.renderedMarkup !== content) {
      container.renderedMarkup = content;
      container.innerHTML = content;
    }
  }
}

export function showMarketWarnings(dialog, feed, stock, quote, indexQuote, shortHeat) {
  const openSections = [...dialog.querySelectorAll(".warning-breakdown")].map(section => section.open);
  const row = feed?.stocks?.[stock.id];
  const official = row?.official;
  const visible = validOfficial(feed);
  const active = official?.active || [];
  const upcoming = official?.upcoming || [];
  const history = official?.attentionHistory;
  const first = active[0] || upcoming[0];
  const officialStatus = !visible ? "공시 확인 대기" : active.length ? levels[first.level] :
    !official?.complete ? "공시 확인 대기" : upcoming.length ? `${noticeLabel(first)} (${dateLabel(first.effective)} 적용)` :
    "공식 지정 공시 없음";
  const counts = history ? `최근 15거래일 투자주의 공시 ${new Set(history.map(item => item.effective)).size}일` :
    "최근 투자주의 이력 확인 대기";
  const head = dialog.querySelector("h2");
  head.textContent = `${stock.name} 시장경보`;
  const checkedAt = Date.parse(feed?.officialCheckedAt ?? feed?.checkedAt);
  const checked = Number.isFinite(checkedAt) ? `${dateLabel(localDay(checkedAt))} ${timeLabel.format(checkedAt).slice(0, 5)} 조회` : "공시 조회";
  dialog.querySelector(".warning-detail").innerHTML = `
    <div class="warning-official${visible && first ? ` is-${first.level}` : ""}">
      <div class="warning-official-head">
        <div><span>KRX 공식 시장경보</span><strong>${esc(officialStatus)}</strong></div>
        <a href="${kindLink}" target="_blank" rel="noopener noreferrer">${checked} ↗</a>
      </div>
      ${visible ? renderWarningSchedule(first, official?.complete ? official.recentRelease : null, localDay(Date.now())) : ""}
    </div>
    <div class="warning-signal"></div>
    <div class="warning-overview"></div>
    <details class="warning-breakdown"><summary>가격 요건 전체 보기</summary>
      <div class="warning-rule-data"></div>
      <p class="warning-muted">3~15거래일 가격 요건은 키움 KRX 수정종가가 들어오면 반영합니다. 1년 비교와 키움 보완 시세는 네이버 금융 기준입니다. 기준가는 코스닥 호가단위로 올림했습니다.</p>
      <p class="warning-muted">단기과열 추정은 키움 정규장 일봉과 다음 금융의 일별 상장주식수를 사용합니다. 거래회전율은 KRX와 NXT의 정규장 합산 거래대금, 일중 변동성은 KRX 고가와 저가 기준입니다. 가격 기준에는 수정주가를 반영합니다.</p>
      <a href="${overheatLink}" target="_blank" rel="noopener noreferrer">KRX 단기과열 공시 예시 ↗</a>
    </details>
    <details class="warning-breakdown"><summary>공시 및 투자주의 이력</summary>
      ${first ? `<p>${visible ? "지정 및 예정 내역" : "마지막 조회 내역"}</p><ul>${[...active, ...upcoming].map(approvalLine).join("")}</ul>` : ""}
      <p>${counts}</p>
      ${history?.length ? `<ul>${history.map(approvalLine).join("")}</ul>` : ""}
      <p class="warning-muted">계좌 집중도, 시가총액 예외, 반복지정과 지정예고 후 판단기간 등은 KIND 공시에서 확인하세요.</p>
    </details>`;
  dialog.dataset.stockId = stock.id;
  if (dialog.open) {
    dialog.querySelectorAll(".warning-breakdown").forEach((section, index) => { section.open = Boolean(openSections[index]); });
  }
  updateMarketWarningPrices(dialog, feed, stock, quote, indexQuote, shortHeat);
  if (!dialog.open) dialog.showModal();
}
