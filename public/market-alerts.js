import { esc, signClass, fmtKst, fmtPct, fmtPrice, loadJson, initTheme } from "./common.js";
import { bindMarketWarnings, showMarketWarnings, updateMarketWarningPrices, validOfficial } from "./lib/market-warnings.js";
import { marketWarningBoard, priceDistance } from "./lib/warning-board.js";
import { startQuoteFeed } from "./lib/quote-feed.js";
import { relayUrl } from "./lib/relay.js";

const $ = selector => document.querySelector(selector);
const levels = { danger: "투자위험", warning: "투자경고", attention: "투자주의" };
const priceLabels = { hit: "주의 후보 도달", near: "예고 가격 근접", below: "예고 가격 미달", partial: "일부 비교", unknown: "가격 자료 대기" };
const decisionGuide = "예고는 지정 전 단계입니다. 예고 가격은 추정값이며 취소선은 당일 상한가 초과입니다.";
const viewCopy = {
  overview: decisionGuide,
  active: decisionGuide,
  watch: "공시된 지정 예정과 예고 가격을 충족한 종목부터 표시합니다. 근접은 예고 가격 기준까지 5% 이내입니다. 지정 여부는 추가 요건과 KRX 공시로 확인합니다.",
  waiting: "공식 지정 여부를 확인 중인 종목입니다.",
};
const emptyCopy = { overview: "현재 확인된 주요 경보 종목이 없습니다.", active: "현재 확인된 지정 종목이 없습니다.", watch: "현재 확인된 미지정 종목이 없습니다.", waiting: "공시 확인 중인 종목이 없습니다." };
const won = value => Number.isFinite(value) ? `${fmtPrice(value, "KRW")}원` : "—";
const time = day => day ? `<time datetime="${esc(day)}" title="${esc(day)}">${esc(day.slice(5).replace("-", "/"))}</time>` : "—";
const meta = value => value ? `<small class="alerts-meta">${esc(value)}</small>` : "";
const status = (text, tone) => `<span class="alerts-status is-${tone}">${esc(text)}</span>`;
let snapshot, warnings, shortHeat;
let view = "overview";
let lastMarkup = "";
let dialogOfficial = false;


function scheduledNotice(notice) {
  return notice ? meta(`${notice.effective} ${levels[notice.level]} 지정 예정`) : "";
}

function stockCell(stock, detail = "") {
  return `<th scope="row"><div class="alerts-name"><button type="button" class="alerts-stock" data-alerts-stock="${esc(stock.id)}"
    aria-label="${esc(stock.name)} 시장경보 상세" title="${esc(stock.id)}">${esc(stock.name)}</button>${detail}</div></th>`;
}

function sourceLink(source, text, description) {
  return source ? `<a class="alerts-source-link" href="${esc(source)}" target="_blank"
    rel="noopener noreferrer" title="${esc(description)} 공시 원문" aria-label="${esc(description)} KRX 공시">${text}</a>` : text;
}

function decisionCell(kind, title, decision, reference, fallback,
  { shared, next, source, explanation, label = "", limit } = {}) {
  const price = decision?.price;
  const above = limit?.date && decision?.date === limit.date && Number.isFinite(limit.price) &&
    limit.price > 0 && Number.isFinite(price) && price > limit.price;
  if (above) {
    explanation = [explanation, `${limit.date} 상한가 ${won(limit.price)} 초과`].filter(Boolean).join(", ");
    if (kind === "halt" && !label) label = '<span class="alerts-ceiling">상한가 초과</span>';
  }
  const distance = priceDistance(price, reference);
  const operator = kind === "release" ? "이하" : "이상";
  if (decision?.closeMet) label = "공시 대기";
  const note = label && Number.isFinite(price) ? sourceLink(source, label, explanation) : "";
  const date = decision?.date;
  const dates = date ? `<span class="alerts-dates${shared === date ? " is-shared" : ""}">${time(date)}${next ? " <span>재판단</span>" : ""}</span>` : "";
  const value = Number.isFinite(price)
    ? `<strong>${won(price)} <span>${operator}</span></strong>${distance == null ? "" :
      `<span class="alerts-distance ${signClass(distance)}">${fmtPct(distance)}</span>`}`
    : `<span class="alerts-pending">${sourceLink(source, fallback, explanation)}</span>`;
  return `<td class="alerts-target alerts-${kind}${decision ? "" : " is-empty"}${above ? " is-above" : ""}"${decision ? ` data-decision="${kind}"` : ""}
    ${explanation ? `title="${esc(explanation)}"` : ""}>
    <span class="alerts-target-label">${title}</span>
    <div class="alerts-value">${dates || note ? `<span class="alerts-hint">${dates}${note ? `<span class="alerts-qualifier">${note}</span>` : ""}</span>` : ""}${decision ? value : "—"}</div>
  </td>`;
}

function releaseCells({ stock, first, schedule, releaseCheck: check, comparison }) {
  const review = schedule?.fields.find(field => field.label === "최초 해제 판단일");
  const release = schedule?.fields.find(field => ["확정 해제일", "해제 가능일", "해제일"].includes(field.label));
  const firstDay = review?.date || (first?.released ? first.releaseReview?.date : null);
  const original = schedule?.source || (/^https:\/\/kind\.krx\.co\.kr\/external\//.test(first?.releaseReview?.source) ? first.releaseReview.source : null);
  const initial = firstDay ? sourceLink(original, time(firstDay), `${stock.name} 최초 해제 판단일 ${firstDay}`) :
    (first && first.level !== "attention" && !first.released ? "공시 대기" : "—");
  const column = `<td class="alerts-first${firstDay ? "" : " is-unavailable"}"><span>최초 해제 판단일</span>${initial}</td>`;
  const cell = (item, fallback, opts) => column + decisionCell("release", "경보 해제", item, comparison.price, fallback, opts);
  if (first?.level === "attention") return cell({}, "지정 1거래일");
  if (release?.label === "확정 해제일") return cell({}, `${time(release.date)} 해제 확정`);
  const next = check?.date && firstDay && check.date > firstDay;
  const decision = check ? { ...check, date: check.date === firstDay ? null : check.date } : first && {};
  const effective = check?.followingDate || release?.date;
  const explanation = [check?.date && `${check.date} 종가 판단`,
    effective && `${effective} 해제 가능`].filter(Boolean).join(", ");
  return cell(decision, check ? "산정 대기" : esc(release?.text || "공시 대기"), { next, explanation });
}

function haltCell({ stock, first, haltCheck: check, comparison, upperLimit, escalation }, shared) {
  const cell = (item, fallback, opts) => decisionCell("halt", "거래정지", item, comparison.price, fallback, opts);
  if (!check) {
    if (escalation?.withHalt && escalation.source) return cell({}, "위험 지정 시", {
      source: escalation.source, explanation: "투자위험 지정 시 거래정지" });
    if (first?.level === "danger") return cell({}, "추가 정지 공시 확인");
    return cell(null);
  }
  const label = check.additional ? "추가 예고" : check.source ? "정지 예고" : "";
  return cell(check, "정지 예고", { label, shared, limit: upperLimit, source: check.source,
    explanation: `${stock.name} ${check.possibleHaltDate} 거래정지 조건` });
}

function escalationInfo(escalation, stage) {
  if (escalation.awaitingWindow) return { label: "투자위험 예고 판단 대기", detail: "" };
  const name = levels[stage];
  const priced = Number.isFinite(escalation.price);
  const label = escalation.withHalt && escalation.source ? "투자위험 지정 및 정지 예고" :
    escalation.source ? (priced ? `${name} 지정 기준` : `${name} 지정예고 공시`) : `${name} 예고 추정가`;
  const date = escalation.date ? `${time(escalation.date)} ` : "";
  const link = sourceLink(escalation.source, date + label, label);
  return { label, detail: link + (escalation.source && priced ? " (추가 요건)" : "") };
}

function escalationCell({ escalation, escalationStage: stage, comparison, proximity, first, upperLimit }, shared) {
  const cell = (kind, item, fallback, opts) => decisionCell(kind, "다음 경보", item, comparison.price, fallback, opts);
  if (first?.level === "danger") return cell("last", {}, "최고 단계");
  if (!escalation) {
    const rule = !first && proximity?.state === "hit" && proximity.rule;
    if (rule) return cell("candidate", { price: rule.cutoffPrice }, "기준가 확인 중", { label: "주의 후보" });
    return cell(stage, {}, `${levels[stage]} 기준 확인 중`);
  }
  const { label } = escalationInfo(escalation, stage);
  const basis = escalation.days && escalation.percent ? `, ${escalation.days}거래일 +${escalation.percent}%` : "";
  const step = escalation.source ? "지정 조건" : "예고";
  const badge = `<b class="alerts-destination">${levels[stage]}</b> <span>${step}</span>`;
  const fallback = escalation.awaitingWindow ? "투자위험 예고 대기" :
    escalation.source ? label : `${levels[stage]} 기준 확인 중`;
  return cell(stage, escalation, fallback, { label: badge, shared, source: escalation.source, limit: upperLimit,
    explanation: label + basis });
}

function comparisonCell({ stock, comparison, officialClose }) {
  const { price, live, date } = comparison;
  const change = live ? stock.q.chg : officialClose?.dayChange;
  const rate = Number.isFinite(change) ? `<span class="alerts-change ${signClass(change)}" title="전일 대비">${fmtPct(change)}</span>` : "";
  return `<td class="alerts-reference" title="${live ? `장중 ${fmtKst(stock.q.at, false)}` : date ? `${esc(date)} 종가` : "시세 대기"}">
    <div class="alerts-value">${!live && date ? '<span class="alerts-hint">종가</span>' : ""}<strong>${won(price)}</strong>${rate}</div></td>`;
}

function overviewRow(row, shared) {
  const { stock, first, upcoming, escalation, proximity } = row;
  const firstDate = first?.releaseReview?.date;
  const maintained = firstDate && warnings.officialDate > firstDate && !first.released &&
    row.releaseCheck?.date > firstDate && !row.releaseCheck.closeMet;
  const current = first ? status(maintained ? levels[first.level].slice(2) + " 유지" : levels[first.level], first.level)
    : escalation?.source ? status("경고 지정예고", "planned")
      : upcoming ? status(`${levels[upcoming.level].slice(2)} 예정`, "planned") : status(priceLabels.hit, "hit");
  const reason = first?.reason || (upcoming ? `${upcoming.effective} ${levels[upcoming.level]} 지정 예정`
    : `KRX 지정 공시 없음. ${proximity?.intraday ? "장중 " : ""}투자경고 예고 가격 조건 충족.`);
  return `<tr data-stock="${esc(stock.id)}">
    ${stockCell(stock, `<div class="alerts-state" title="${esc(reason)}">${current}</div>`)}
    ${comparisonCell(row)}${releaseCells(row)}${escalationCell(row, shared.alert)}${haltCell(row, shared.halt)}
  </tr>`;
}

function watchEscalation(escalation, stage, reference) {
  if (!escalation) return "";
  const { label, detail } = escalationInfo(escalation, stage);
  const distance = priceDistance(escalation.price, reference);
  const price = Number.isFinite(escalation.price) ? `<strong>${won(escalation.price)} 이상</strong>` : "";
  const rate = distance == null ? "" : `<span class="${signClass(distance)}">${fmtPct(distance)}</span>`;
  return `<small class="alerts-meta" data-decision="${stage}">${detail || label} ${price} ${rate}</small>`;
}

function riskRow({ stock, upcoming, proximity, comparison, escalation, escalationStage }) {
  const { state, rule, basis, intraday, waiting, quote, remaining, complete } = proximity;
  const priceBasis = basis ? `${basis} ${intraday ? "장중" : "종가"}` : "";
  const distance = state === "hit" ? "도달" : Number.isFinite(remaining) ? `+${remaining.toFixed(2)}%` : "—";
  return `<tr data-stock="${esc(stock.id)}" data-price-state="${state}">
    ${stockCell(stock)}
    <td>${escalation?.source ? status("경고 지정예고", "planned")
      : upcoming ? status(`${levels[upcoming.level]} 예정`, "planned") + scheduledNotice(upcoming) : status(priceLabels[state], state)}
      ${watchEscalation(escalation, escalationStage, comparison.price)}${escalation?.price ? meta(`${won(comparison.price)} 대비`) : ""}
      ${upcoming && rule ? meta(priceLabels[state]) : ""}${rule && !complete ? meta("일부 기간만 비교") : ""}</td>
    <td class="alerts-desktop">${won(quote)}${meta(priceBasis)}${waiting ? meta("당일 가격 대기") : ""}</td>
    <td class="alerts-desktop">${won(rule?.cutoffPrice)}${meta(rule?.text)}</td>
    <td><span class="alerts-focus">${distance}</span>
      ${rule ? `<span class="alerts-mobile">${meta(`기준 ${won(rule.cutoffPrice)}`)}${meta(rule.text)}
        ${meta(`${won(quote)} 기준`)}${meta(priceBasis)}${waiting ? meta("당일 가격 대기") : ""}</span>` : ""}</td>
  </tr>`;
}

function waitingRow({ stock, upcoming, recheck }) {
  return `<tr data-stock="${esc(stock.id)}">${stockCell(stock)}
    <td>${status(recheck ? `${recheck} 공시 확인 중` : "공시 확인 중", "unknown")}${scheduledNotice(upcoming)}</td></tr>`;
}

const dateCol = label => `<th scope="col" class="alerts-desktop">${label}</th>`;
function commonDay(rows, key) {
  const dates = new Set(rows.map(row => row[key]?.date).filter(Boolean));
  return dates.size === 1 ? [...dates][0] : null;
}

function overviewHeader(shared, latest) {
  const day = date => date ? `<span class="alerts-day" title="종가 판단일">${time(date)}</span>` : "";
  return `<th scope="col">${latest ? "현재가" : "종가"} <span>전일비</span></th>
    <th scope="col" class="alerts-first">최초 해제 판단일</th>
    <th scope="col">경보 해제 <span>이하</span></th>
    <th scope="col" class="alerts-next">다음 경보 <span>이상</span>${day(shared.alert)}</th>
    <th scope="col" class="alerts-stop">거래정지 <span>이상</span>${day(shared.halt)}</th>`;
}
const tables = {
  overview: { row: overviewRow, header: overviewHeader },
  active: { row: overviewRow, header: overviewHeader },
  watch: { row: riskRow, header: `<th scope="col">가격 접근도</th>${dateCol("비교 가격")}${dateCol("가까운 가격 기준")}<th scope="col">기준까지</th>` },
  waiting: { row: waitingRow, header: '<th scope="col">공시 상태</th>' },
};

function render() {
  const board = marketWarningBoard(snapshot.stocks, warnings, snapshot.indices, shortHeat);
  board.overview = [...board.active, ...board.watch.filter(entry =>
    entry.upcoming || entry.escalation?.source || entry.proximity.state === "hit")];
  const checkedAt = warnings?.officialCheckedAt ?? warnings?.checkedAt;
  const closeDate = [...board.active, ...board.watch].map(row => row.officialClose?.date || "").sort().at(-1);
  const scope = [`국내 보안주 ${board.total}종목`, closeDate ? `${closeDate} KRX 종가, 다음 금융` : null,
    board.verified ? `KRX 공시 ${fmtKst(checkedAt)} 조회` : "최신 KRX 공시 확인 대기"].filter(Boolean).join(" / ");
  if ($("#alerts-scope").textContent !== scope) $("#alerts-scope").textContent = scope;
  if (view === "waiting" && !board.waiting.length) view = "overview";
  for (const button of document.querySelectorAll("[data-alerts-view]")) {
    const desk = button.dataset.alertsView;
    const count = String(board[desk].length);
    const countLabel = button.querySelector("span");
    if (countLabel.textContent !== count) countLabel.textContent = count;
    button.setAttribute("aria-pressed", String(view === desk));
    button.hidden = desk === "waiting" && !board.waiting.length;
  }
  const latest = board[view].reduce((stamp, item) => item.comparison.live ? Math.max(stamp, Date.parse(item.stock.q.at)) : stamp, 0);
  const basis = latest ? `장중 ${fmtKst(latest, false)}` : closeDate ? `${closeDate.slice(5).replace("-", "/")} 종가` : "";
  const guide = $("#alerts-guide");
  const path = "투자주의 → 투자경고 → 투자위험";
  const detail = (basis ? `${basis} 기준. ` : "") + viewCopy[view];
  if (viewCopy[view] === decisionGuide) {
    if (guide.textContent !== path + " " + detail) {
      const order = document.createElement("strong");
      order.className = "alerts-order";
      order.textContent = path;
      guide.replaceChildren(order, document.createTextNode(" " + detail));
    }
  } else if (guide.textContent !== viewCopy[view]) guide.textContent = viewCopy[view];
  const query = $("#alerts-search").value.trim().toLowerCase();
  const rows = board[view].filter(({ stock }) => `${stock.name} ${stock.id}`.toLowerCase().includes(query));
  const { row, header } = tables[view];
  const concise = row === overviewRow;
  const shared = concise ? { alert: commonDay(rows, "escalation"), halt: commonDay(rows, "haltCheck") } : null;
  const label = { overview: "주요 경보 종목과 해제 일정", active: "현재 지정 종목과 해제 일정", watch: "미지정 종목의 급등 가격 기준", waiting: "공시 확인 중인 종목" }[view];
  const markup = rows.length ? `<table class="alerts-table${concise ? " alerts-table-overview" : ""}${concise && !latest ? " is-close" : ""}" aria-label="${label}">
    <thead><tr><th scope="col">종목${concise ? '<span class="alerts-current">현재 경보</span>' : ""}</th>${concise ? header(shared, latest) : header}</tr></thead><tbody>${rows.map(item => row(item, shared)).join("")}</tbody></table>
    ${concise ? '<p class="alerts-price-note">거래정지는 경보 단계와 별도로 판단합니다. 밑줄은 KRX 공시입니다. 실제 지정, 정지, 해제는 추가 요건과 거래소 공시로 확인하세요. %는 표시 가격에서 기준가까지의 변동률입니다. 시세가 지연되면 최근 KRX 종가를 표시합니다.</p>' : ""}` :
    `<p class="alerts-empty">${query ? "검색 결과가 없습니다." : emptyCopy[view]}</p>`;
  if (markup === lastMarkup) return;
  const focused = document.activeElement?.dataset.alertsStock;
  const result = $("#alerts-result");
  result.innerHTML = markup;
  if (focused) result.querySelector(`[data-alerts-stock="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  lastMarkup = markup;
}

function dialogStock() {
  return snapshot.stocks.find(stock => stock.id === $("#market-warning-dialog").dataset.stockId);
}

function warningDialog(stock, officialChanged = false) {
  const dialog = $("#market-warning-dialog");
  const heat = shortHeat?.stocks?.[stock.id];
  const isOfficial = validOfficial(warnings);
  const draw = officialChanged || !dialog.open || isOfficial !== dialogOfficial ? showMarketWarnings : updateMarketWarningPrices;
  dialogOfficial = isOfficial;
  draw(dialog, warnings, stock, stock.q, snapshot.indices[stock.market]?.q,
    heat ? { ...heat, checkedAt: shortHeat.checkedAt } : null);
}

function updateQuotes(payload) {
  snapshot.stocks.forEach(stock => {
    const packed = payload?.q?.[stock.id];
    if (!packed) return;
    const [p, chg, , , , at, st, source] = packed;
    if (Date.parse(at) >= (Date.parse(stock.q?.at) || 0)) {
      stock.q = { p, chg, at, st, src: payload.quoteSources?.[stock.id] || source || "naver" };
    }
  });
  for (const [market, index] of Object.entries(payload?.idx || {})) {
    const old = snapshot.indices[market];
    if (old && Date.parse(index.at) >= (Date.parse(old.q?.at) || 0)) old.q = index;
  }
  render();
  if ($("#market-warning-dialog").open) {
    const stock = dialogStock();
    if (stock) warningDialog(stock);
  }
}

function warningFeed(relayConfig) {
  let relay;
  let discoveredAt = -Infinity;
  let running = false;

  async function fetchWarnings(url) {
    try {
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(4000) });
      return response.ok ? await response.json() : null;
    } catch { return null; }
  }

  return async function refreshWarnings() {
    if (document.hidden || running) return;
    running = true;
    try {
      const now = Date.now();
      if (relayConfig && now - discoveredAt >= 60000) {
        discoveredAt = now;
        const config = new URL(relayConfig);
        config.searchParams.set("t", Math.floor(now / 60000));
        relay = relayUrl((await fetchWarnings(config))?.url) || relay;
      }
      const current = relay && await fetchWarnings(new URL("/market-warnings.json", relay));
      const currentAt = Date.parse(current?.checkedAt);
      const previousAt = Date.parse(warnings?.checkedAt) || 0;
      const next = current?.stocks && currentAt >= previousAt
        ? current : await fetchWarnings("data/market-warnings.json");
      const changed = next?.stocks && Date.parse(next.checkedAt) > previousAt;
      if (changed) warnings = next;
      render();
      const stock = $("#market-warning-dialog").open ? dialogStock() : null;
      if (stock) warningDialog(stock, changed);
    } finally {
      running = false;
    }
  };
}

async function refreshHeat(path) {
  if (document.hidden) return;
  const next = await fetch(`${path}?minute=${Math.floor(Date.now() / 60000)}`,
    { cache: "no-store", signal: AbortSignal.timeout(5000) })
    .then(response => response.ok ? response.json() : null).catch(() => null);
  if (next?.stocks && next.checkedAt > (shortHeat?.checkedAt || "")) {
    shortHeat = next;
    render();
    const stock = $("#market-warning-dialog").open ? dialogStock() : null;
    if (stock) warningDialog(stock);
  }
}

function setViewFromHash() {
  const requested = location.hash.slice(1);
  view = Object.hasOwn(tables, requested) ? requested : "overview";
  render();
}

async function main() {
  initTheme();
  const [data, metadata, notices] = await Promise.all(
    ["snapshot", "meta", "market-warnings"].map(name => loadJson(`data/${name}.json`).catch(() => null)));
  if (!data?.stocks) {
    $("#alerts-scope").textContent = "종목 자료를 불러오지 못했습니다.";
    return;
  }
  snapshot = { ...data, stocks: data.stocks.filter(stock => stock.kind === "KR") };
  warnings = notices;
  const base = structuredClone(snapshot);
  bindMarketWarnings($("#market-warning-dialog"));
  $("#alerts-search").addEventListener("input", render);
  $("#alerts-board").addEventListener("click", event => {
    const button = event.target.closest("[data-alerts-view]");
    if (button) {
      view = button.dataset.alertsView;
      history.replaceState(null, "", view === "overview" ? location.pathname + location.search : `#${view}`);
      render();
    }
    const stockButton = event.target.closest("[data-alerts-stock]");
    const stock = stockButton && snapshot.stocks.find(item => item.id === stockButton.dataset.alertsStock);
    if (stock) warningDialog(stock, true);
  });
  window.addEventListener("hashchange", setViewFromHash);
  $("#alerts-board").hidden = false;
  setViewFromHash();
  startQuoteFeed(metadata?.live, {
    onQuotes: updateQuotes,
    onRelayLost: cloud => {
      snapshot = structuredClone(base);
      updateQuotes(cloud);
    },
  });
  const repo = metadata?.live?.repo;
  const heatPath = repo ? `https://raw.githubusercontent.com/${repo}/short-heat/short-heat.json` : "data/short-heat.json";
  const refreshWarnings = warningFeed(metadata?.live?.relayConfig);
  const refresh = () => { void refreshHeat(heatPath); void refreshWarnings(); };
  refresh();
  setInterval(refresh, 60000);
  document.addEventListener("visibilitychange", refresh);
}

main();
