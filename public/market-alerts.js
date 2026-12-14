import { esc, fmtKst, fmtPct, fmtPrice, loadJson, initTheme } from "./common.js";
import { bindMarketWarnings, showMarketWarnings, updateMarketWarningPrices, validOfficial } from "./lib/market-warnings.js";
import { marketWarningBoard, priceDistance } from "./lib/warning-board.js";
import { startQuoteFeed } from "./lib/quote-feed.js";
import { relayUrl } from "./lib/relay.js";

const $ = selector => document.querySelector(selector);
const levels = { danger: "투자위험", warning: "투자경고", attention: "투자주의" };
const priceLabels = { hit: "주의 후보 도달", near: "예고 가격 근접", below: "예고 가격 미달", partial: "일부 비교", unknown: "가격 자료 대기" };
const viewCopy = {
  overview: "판단은 해당일 종가 기준입니다. 괄호 속 %는 현재가에서 각 기준 종가까지의 변동률입니다.",
  active: "판단은 해당일 종가 기준입니다. 괄호 속 %는 현재가에서 각 기준 종가까지의 변동률입니다.",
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

function stockCell(stock) {
  return `<th scope="row"><button type="button" class="alerts-stock" data-alerts-stock="${esc(stock.id)}"
    aria-label="${esc(stock.name)} 시장경보 상세" title="${esc(stock.id)}">${esc(stock.name)}</button></th>`;
}

function percentCell(value, kind) {
  const tone = Number.isFinite(value) && value !== 0 ? (value > 0 ? "up" : "down") : "";
  return `<td class="alerts-num ${kind}-${tone}">${Number.isFinite(value) ? fmtPct(value) : "—"}</td>`;
}

function decisionLine({ kind, label, date, price, operator = "이상", source, note }, reference) {
  const judgment = date ? `${time(date)} ` : "";
  const title = source
    ? `<a class="alerts-source-link" href="${esc(source)}" target="_blank" rel="noopener noreferrer">${label}</a>`
    : label;
  const distance = priceDistance(price, reference);
  const value = Number.isFinite(price)
    ? ` <strong>${won(price)} ${operator}</strong>${distance === null ? "" : ` <span class="alerts-distance">(${fmtPct(distance)})</span>`}`
    : "";
  return `<small class="alerts-meta alerts-decision" data-decision="${kind}">${judgment}${title}${value}${note ? ` <span class="alerts-decision-note">${note}</span>` : ""}</small>`;
}

function escalationLine(escalation, escalationStage, reference) {
  if (!escalation) return "";
  if (escalation.awaitingWindow) return decisionLine({ kind: "danger", label: "위험 예고 판단 대기" }, reference);
  const stage = escalationStage === "danger" ? "위험" : "경고";
  const priced = Number.isFinite(escalation.price);
  const label = escalation.source ? (priced ? `${stage} 지정 하한` : `${stage} 지정예고 공시`) : `${stage} 예고 참고가`;
  return decisionLine({ ...escalation, kind: escalationStage, label,
    note: escalation.source && priced ? "추가 요건" : !escalation.source ? "일반 급등" : "" }, reference);
}

function overviewRow({ stock, first, upcoming, schedule, proximity, officialClose, comparison, releaseCheck, haltCheck,
  escalation, escalationStage }) {
  const { price, live, date: priceDate } = comparison;
  const dayChange = officialClose?.dayChange;
  const priceLabel = live ? "장중 현재가" : priceDate ? `${priceDate.slice(5).replace("-", "/")} 종가` : "";
  const review = schedule?.fields.find(field => field.label === "최초 해제 판단일");
  const release = schedule?.fields.find(field => ["확정 해제일", "해제 가능일", "해제일"].includes(field.label));
  const candidate = !first && proximity?.state === "hit" && proximity.rule;
  const current = first ? status(levels[first.level], first.level)
    : escalation?.source ? status("경고 지정예고", "planned")
      : upcoming ? status(`${levels[upcoming.level].slice(2)} 예정`, "planned") : status(priceLabels.hit, "hit");
  const releaseLine = releaseCheck ? decisionLine({ ...releaseCheck, kind: "release", operator: "이하",
    label: Number.isFinite(releaseCheck.price) ? "해제 기준" : "해제 기준 대기",
    note: releaseCheck.closeMet ? "가격 충족, 공시 대기" : "" }, price) : "";
  const halt = haltCheck ? decisionLine({ ...haltCheck, kind: "halt", label: "정지 기준",
    note: haltCheck.closeMet ? `${time(haltCheck.possibleHaltDate)} 정지 공시 대기`
      : `${time(haltCheck.possibleHaltDate)} 정지 ${haltCheck.source ? "예고" : "가능"}` }, price) : "";
  const next = escalationLine(escalation, escalationStage, price);
  const candidateLine = candidate && !next ? decisionLine({ kind: "candidate", label: "주의 후보",
    price: candidate.cutoffPrice }, price) : "";
  const reviewDate = schedule?.source && review?.date
    ? `<a class="alerts-source-link" href="${esc(schedule.source)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(stock.name)} KRX 지정 공시, ${esc(review.date)}">${time(review.date)}</a>`
    : time(review?.date);
  const releaseDate = releaseCheck ? `${time(releaseCheck.followingDate)}<sup>*</sup>`
    : release?.date ? `${time(release.date)}${release.label === "해제 가능일" ? "<sup>*</sup>" : ""}`
    : release?.text ? esc(release.text) : first?.level === "attention" ? "1거래일" : "—";
  const reason = first?.reason || (upcoming ? `${upcoming.effective} ${levels[upcoming.level]} 지정 예정`
    : candidate ? `KRX 지정 공시 없음. ${proximity.intraday ? "장중 " : ""}투자경고 예고 가격 조건 충족.` : "");
  return `<tr data-stock="${esc(stock.id)}">
    ${stockCell(stock)}
    <td class="alerts-num">${won(price)}${meta(priceLabel)}</td>
    ${percentCell(dayChange, "change")}
    <td title="${esc(reason)}">${current}</td>
    <td class="alerts-decisions">${releaseLine + halt + next + candidateLine || "—"}</td>
    <td>${reviewDate}</td>
    <td>${releaseDate}</td>
  </tr>`;
}

function riskRow({ stock, upcoming, proximity, comparison, escalation, escalationStage }) {
  const { state, rule, basis, intraday, waiting, quote, remaining, complete } = proximity;
  const priceBasis = basis ? `${basis} ${intraday ? "장중" : "종가"}` : "";
  const distance = state === "hit" ? "도달" : Number.isFinite(remaining) ? `+${remaining.toFixed(2)}%` : "—";
  return `<tr data-stock="${esc(stock.id)}" data-price-state="${state}">
    ${stockCell(stock)}
    <td>${escalation?.source ? status("경고 지정예고", "planned")
      : upcoming ? status(`${levels[upcoming.level]} 예정`, "planned") + scheduledNotice(upcoming) : status(priceLabels[state], state)}
      ${escalationLine(escalation, escalationStage, comparison.price)}${escalation?.price ? meta(`${won(comparison.price)} 대비`) : ""}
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
const overviewColumns = "<colgroup>" + "<col>".repeat(7) + "</colgroup>";
const overviewHeader = [
  ["현재가 / 종가", true], ["종가 전일비", true], ["현재 상태"], ["판단 기준 종가"], ["최초 해제 판단일"], ["해제 가능일"],
].map(([label, numeric]) => `<th scope="col"${numeric ? ' class="alerts-num"' : ""}>${label}</th>`).join("");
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
  const guide = viewCopy[view];
  if ($("#alerts-guide").textContent !== guide) $("#alerts-guide").textContent = guide;
  const query = $("#alerts-search").value.trim().toLowerCase();
  const rows = board[view].filter(({ stock }) => `${stock.name} ${stock.id}`.toLowerCase().includes(query));
  const { row, header } = tables[view];
  const concise = row === overviewRow;
  const label = { overview: "주요 경보 종목과 해제 일정", active: "현재 지정 종목과 해제 일정", watch: "미지정 종목의 급등 가격 기준", waiting: "공시 확인 중인 종목" }[view];
  const markup = rows.length ? `<table class="alerts-table${concise ? " alerts-table-overview" : ""}" aria-label="${label}">${concise ? overviewColumns : ""}
    <thead><tr><th scope="col">종목</th>${header}</tr></thead><tbody>${rows.map(row).join("")}</tbody></table>
    ${concise ? '<p class="alerts-price-note">장중에는 KRX 현재가, 그 외에는 최근 KRX 종가를 비교에 사용합니다. 거래정지는 투자경고가 유지될 때 적용됩니다. 지정 하한에는 공시의 추가 요건이 적용됩니다. 별표는 조건부 해제일입니다.</p>' : ""}` :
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
    const [p, , , , , at, st, source] = packed;
    if (Date.parse(at) >= (Date.parse(stock.q?.at) || 0)) {
      stock.q = { p, at, st, src: payload.quoteSources?.[stock.id] || source || "naver" };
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
