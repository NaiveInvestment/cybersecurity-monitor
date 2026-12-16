import { esc, signClass, fmtKst, fmtPct, fmtPrice, loadJson, initTheme } from "./common.js";
import { bindMarketWarnings, showMarketWarnings, updateMarketWarningPrices, validOfficial } from "./lib/market-warnings.js";
import { marketWarningBoard, priceDistance } from "./lib/warning-board.js";
import { startQuoteFeed } from "./lib/quote-feed.js";
import { relayUrl } from "./lib/relay.js";

const $ = selector => document.querySelector(selector);
const levels = { danger: "투자위험", warning: "투자경고", attention: "투자주의" };
const priceLabels = { hit: "주의 후보 도달", near: "예고 가격 근접", below: "예고 가격 미달", partial: "일부 비교", unknown: "가격 자료 대기" };
const decisionGuide = "최초 판단일은 해제일과 다릅니다. %는 표시 가격 대비 차이입니다. 추정가는 지정예고가 나올 수 있는 가격입니다. 밑줄은 KRX 공시입니다.";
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

function shortNote(kind, decision) {
  if (kind === "halt") {
    if (decision.closeMet) return "거래정지 공시 대기";
    return decision.additional ? "추가 거래정지 예고" : decision.source ? "거래정지 예고" : "거래정지 기준";
  }
  if (decision.closeMet) return "공시 대기";
  if (kind === "danger" && decision.source && decision.withHalt) return "위험+정지 예고";
  if (kind === "danger" || kind === "warning") {
    return levels[kind] + (decision.source ? " 지정 기준" : " 예고 추정가");
  }
  return kind === "candidate" ? "주의 후보" : "";
}

function decisionCell(kind, title, decision, reference, fallback, { shared, next, source, explanation } = {}) {
  const price = decision?.price;
  const distance = priceDistance(price, reference);
  const operator = kind === "release" ? "이하" : "이상";
  const note = Number.isFinite(price) ? shortNote(kind, decision) : "";
  const label = note ? sourceLink(source, esc(note), explanation) : "";
  const date = decision?.date;
  const dates = date ? `<span class="alerts-dates${shared === date ? " is-shared" : ""}">${time(date)}${next ? " <span>재판단</span>" : ""}</span>` : "";
  const compact = decision?.awaitingWindow ? "투자위험 예고 판단 대기" : fallback;
  const value = Number.isFinite(price)
    ? `<strong>${won(price)} <span>${operator}</span></strong>${distance == null ? "" :
      `<span class="alerts-distance ${signClass(distance)}">${fmtPct(distance)}</span>`}`
    : `<span class="alerts-pending">${sourceLink(source, compact, explanation)}</span>`;
  const tag = kind === "release" ? "td" : "div";
  return `<${tag} class="alerts-target${decision ? "" : " is-empty"}"${decision ? ` data-decision="${kind}"` : ""}
    ${explanation ? `title="${esc(explanation)}"` : ""}>
    <span class="alerts-target-label">${title}</span>
    <div class="alerts-value">${dates || note ? `<span class="alerts-hint">${dates}${note ? `<span>${label}</span>` : ""}</span>` : ""}${decision ? value : "—"}</div>
  </${tag}>`;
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

function upperCell(row, shared) {
  const { stock, haltCheck: check, comparison, first } = row;
  const actions = [];
  if (check) {
    const explanation = `${stock.name} ${check.possibleHaltDate} 거래정지 조건`;
    actions.push(decisionCell("halt", "상위 경보", check, comparison.price,
      check.additional ? "추가 거래정지 예고" : "거래정지 예고", { shared, source: check.source, explanation }));
  }
  if (row.escalation || (!first && row.proximity?.state === "hit")) actions.push(escalationCell(row, shared));
  if (!actions.length) {
    const pending = first?.level === "danger" ? "추가 정지 공시 확인" : "기준가 미확인";
    actions.push(`<div class="alerts-target"><span class="alerts-target-label">상위 경보</span><span class="alerts-pending">${pending}</span></div>`);
  }
  return `<td class="alerts-upper"><div class="alerts-actions">${actions.join("")}</div></td>`;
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

function escalationCell({ escalation, escalationStage, comparison, proximity, first }, shared) {
  if (!escalation) {
    const rule = !first && proximity?.state === "hit" && proximity.rule;
    return decisionCell("candidate", "상위 경보", rule && { price: rule.cutoffPrice }, comparison.price, "기준가 확인 중");
  }
  const { label } = escalationInfo(escalation, escalationStage);
  const basis = escalation.days && escalation.percent ? `, ${escalation.days}거래일 +${escalation.percent}%` : "";
  return decisionCell(escalationStage, "상위 경보", escalation, comparison.price,
    escalation.source ? label : "기준가 확인 중", { shared, source: escalation.source, explanation: label + basis });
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
    ${comparisonCell(row)}${releaseCells(row)}${upperCell(row, shared)}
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
function commonDay(rows) {
  const dates = new Set(rows.flatMap(row => [row.haltCheck?.date, row.escalation?.date]).filter(Boolean));
  return dates.size === 1 ? [...dates][0] : null;
}

function overviewHeader(shared, latest, grouped) {
  const day = date => date ? `<span class="alerts-day" title="종가 판단일">${time(date)}</span>` : "";
  const upper = `상위 경보${grouped ? "" : " <span>이상</span>"}${day(shared)}`;
  const columns = grouped ? `<div class="alerts-actions alerts-key"><div><b>${upper}</b>
    <span>${shortNote("halt", {})}</span></div><span>${shortNote("danger", {})}</span></div>` : upper;
  return `<th scope="col">${latest ? "현재가" : "종가"} <span>전일비</span></th>
    <th scope="col" class="alerts-first">최초 해제 판단일</th>
    <th scope="col">경보 해제 <span>이하</span></th>
    <th scope="col">${columns}</th>`;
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
  const guide = viewCopy[view] === decisionGuide && basis ? `${basis} 기준. ${decisionGuide}` : viewCopy[view];
  if ($("#alerts-guide").textContent !== guide) $("#alerts-guide").textContent = guide;
  const query = $("#alerts-search").value.trim().toLowerCase();
  const rows = board[view].filter(({ stock }) => `${stock.name} ${stock.id}`.toLowerCase().includes(query));
  const { row, header } = tables[view];
  const concise = row === overviewRow;
  const shared = concise ? commonDay(rows) : null;
  // Only share labels for the ordinary pair. A KRX notice keeps its own link and wording.
  const pairs = concise ? rows.filter(item => item.haltCheck && item.escalation) : [];
  const grouped = shared && pairs.length && pairs.every(({ haltCheck, escalation, escalationStage }) =>
    escalationStage === "danger" && !haltCheck.source && !haltCheck.closeMet && !escalation.source &&
    Number.isFinite(haltCheck.price) && Number.isFinite(escalation.price));
  const label = { overview: "주요 경보 종목과 해제 일정", active: "현재 지정 종목과 해제 일정", watch: "미지정 종목의 급등 가격 기준", waiting: "공시 확인 중인 종목" }[view];
  const markup = rows.length ? `<table class="alerts-table${concise ? " alerts-table-overview" : ""}${concise && !latest ? " is-close" : ""}" aria-label="${label}">
    <thead><tr><th scope="col">종목</th>${concise ? header(shared, latest, grouped) : header}</tr></thead><tbody>${rows.map(item => row(item, shared)).join("")}</tbody></table>
    ${concise ? '<p class="alerts-price-note">거래정지 기준은 다음 거래일 정지 여부를 판단하는 종가 조건입니다. 투자위험 예고 추정가는 일반 급등 요건으로 계산합니다. 지정, 정지, 해제는 KRX 공시로 확정됩니다. 시세가 지연되면 최근 KRX 종가를 표시합니다.</p>' : ""}` :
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
