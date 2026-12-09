import { quoteMarket } from "./lib/quote-status.js";
import { esc, fmtKst, fmtPct, initTheme, loadJson } from "./common.js";
import { startQuoteFeed } from "./lib/quote-feed.js";
import { PERIODS, buildGroups, rankGroups, stockMatcher } from "./lib/links.js";

const $ = (id) => document.getElementById(id);
const groupsRoot = $("links-groups");
const rankList = $("links-rank-list");
const searchInput = $("links-search");
const filterNote = $("links-filter");
const timeLabel = $("links-time");
const periodSwitch = $("links-period");

const params = new URLSearchParams(location.search);
const state = {
  period: PERIODS.some((period) => period.id === params.get("p")) ? params.get("p") : "1D",
  query: params.get("q") || "",
  snapshot: null, positions: null, links: null, byId: new Map(),
  openRelated: new Set(), closedRelated: new Set(), lastHtml: "", lastFilter: null,
};
let baseQuotes = {};

// 종목표와 같은 색 농도 공식을 쓴다.
function returnCell(value) {
  const text = fmtPct(value);
  const shown = Number.isFinite(value) ? Number(value.toFixed(1)) : null;
  if (shown === null) return { text, cls: "na" };
  if (shown === 0) return { text, cls: "" };
  const magnitude = Math.abs(shown);
  return {
    text,
    cls: `return-cell ${value > 0 ? "return-positive" : "return-negative"}`,
    strength: (12 + (88 * magnitude) / (magnitude + 35)).toFixed(2),
  };
}

function retHtml(value, tag = "td", extra = "") {
  const cell = returnCell(value);
  const fill = cell.strength ? ` data-return-strength="${cell.strength}"` : "";
  return `<${tag} class="links-ret ${cell.cls} ${extra}"${fill}>${esc(cell.text)}</${tag}>`;
}

function nameCell(row, desc, extra = "") {
  return `<th scope="row"><span class="links-name"${row.listing ? ' lang="en"' : ""}>${esc(row.name)}</span><span class="links-code${row.listing ? " overseas-listing" : ""}">${esc(row.listing || row.code)}</span>${extra}` +
    `<span class="links-desc">${desc}</span></th>`;
}

function groupHtml(group, match) {
  const periodLabel = PERIODS.find((period) => period.id === state.period).label;
  const rowClass = (row, base = "") => [base, match?.(row.id) ? "is-match" : ""].filter(Boolean).join(" ");
  const overseasRows = group.overseas.map((row) =>
    `<tr class="${rowClass(row)}">${nameCell(row, esc(row.desc))}${retHtml(row.ret)}</tr>`).join("");
  const domesticRow = (row) => {
    const source = row.source ? ` <a href="${esc(row.source)}" target="_blank" rel="noopener">공시</a>` : "";
    return `<tr class="${rowClass(row)}">${nameCell(row, esc(row.product || "") + source)}${retHtml(row.ret)}</tr>`;
  };
  const core = group.domestic.filter((row) => row.tier !== "related");
  const related = group.domestic.filter((row) => row.tier === "related");
  // 검색에 걸린 관련 종목은 펼친다. 그 밖에는 사용자가 마지막에 고른 상태를 따른다.
  // 처음에는 테마(양자보안)의 관련 종목과, 주력 종목이 없는 레이어의 관련 종목을 펼쳐 둔다.
  const relatedOpen = (match && related.some((row) => match(row.id))) ||
    (state.openRelated.has(group.id) ? true : state.closedRelated.has(group.id) ? false : group.theme || !core.length);
  const domesticAvgLabel = group.domesticAvgBasis === "core" ? "국내 주력 평균" : "국내 관련 평균";
  const coreTable = core.length
    ? `<table class="links-table"><tbody>${core.map(domesticRow).join("")}</tbody></table>`
    : `<p class="links-none">주력 종목 없음</p>`;
  const relatedBlock = related.length
    ? `<details class="links-related" data-group="${group.id}" data-rendered-open="${relatedOpen ? 1 : 0}"${relatedOpen ? " open" : ""}><summary>관련 종목 ${related.length}개</summary>` +
      `<table class="links-table"><tbody>${related.map(domesticRow).join("")}</tbody></table></details>`
    : "";
  return `<article class="links-group" id="links-${group.id}" aria-labelledby="links-h-${group.id}">
  <header class="links-group-head">
    <div><h2 id="links-h-${group.id}">${esc(group.label)}</h2><p>${esc(group.desc)}</p></div>
    <dl class="links-avg">
      <div><dt>해외 평균</dt>${retHtml(group.overseasAvg, "dd")}</div>
      <div><dt>${domesticAvgLabel}</dt>${retHtml(group.domesticAvg, "dd")}</div>
    </dl>
  </header>
  <div class="links-cols">
    <section aria-label="${esc(group.label)} 해외 종목">
      <h3>해외 <span>${group.overseas.length}개, ${periodLabel}</span></h3>
      ${group.overseas.length ? `<table class="links-table"><tbody>${overseasRows}</tbody></table>` : `<p class="links-none">해외 상장 비교 대상 없음</p>`}
    </section>
    <section aria-label="${esc(group.label)} 국내 종목">
      <h3>국내 <span>${group.domestic.length}개, ${periodLabel}</span></h3>
      ${coreTable}${relatedBlock}
    </section>
  </div>
</article>`;
}

function latestAt(filter) {
  return state.snapshot.stocks.filter(filter).map((stock) => stock.q?.at).filter(Boolean)
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0] || null;
}

function render() {
  const { snapshot, positions, links, period } = state;
  if (!snapshot || !links) return;
  const groups = rankGroups(buildGroups(snapshot, positions, links, period));
  const match = stockMatcher(state.query, state.byId);
  const visible = match
    ? groups.filter((group) => group.overseas.some((row) => match(row.id)) || group.domestic.some((row) => match(row.id)))
    : groups;
  const rankHtml = groups.filter((group) => group.overseas.length).map((group, index) =>
    `<li><button type="button" data-jump="${group.id}"${match && !visible.includes(group) ? ' class="is-dim"' : ""}>` +
    `<span class="links-rank-no">${index + 1}</span><span class="links-rank-name">${esc(group.label)}` +
    `<small>${group.overseas.length}개</small></span>${retHtml(group.overseasAvg, "span", "links-rank-ret")}</button></li>`).join("");
  const groupsHtml = visible.length
    ? visible.map((group) => groupHtml(group, match)).join("")
    : `<p class="empty">찾는 종목이 들어 있는 레이어가 없습니다.</p>`;
  const html = rankHtml + "\u0000" + groupsHtml;
  if (html !== state.lastHtml) {
    state.lastHtml = html;
    rankList.innerHTML = rankHtml;
    groupsRoot.innerHTML = groupsHtml;
    for (const cell of document.querySelectorAll("#links-main [data-return-strength]")) {
      cell.style.setProperty("--return-strength", `${cell.dataset.returnStrength}%`);
    }
  }
  // 실시간 갱신마다 안내 줄을 다시 쓰면 '전체 보기' 버튼의 키보드 초점이 풀리므로 바뀐 때만 쓴다.
  const filterText = match ? `‘${state.query}’ 포함 레이어 ${visible.length}개` : "";
  if (filterText !== state.lastFilter) {
    state.lastFilter = filterText;
    filterNote.hidden = !match;
    filterNote.innerHTML = match ? `<span>${esc(filterText)}</span><button type="button" data-clear>전체 보기</button>` : "";
  }
  const us = latestAt((stock) => quoteMarket(stock) === "US");
  const kr = latestAt((stock) => stock.kind === "KR");
  const time = `시세 미국 ${fmtKst(us)}, 국내 ${fmtKst(kr)}`;
  if (timeLabel.textContent !== time) timeLabel.textContent = time;
}

function syncUrl() {
  const next = new URLSearchParams();
  if (state.period !== "1D") next.set("p", state.period);
  if (state.query) next.set("q", state.query);
  const query = next.toString();
  history.replaceState(null, "", query ? `?${query}` : location.pathname);
}

function selectPeriod(period) {
  state.period = period;
  for (const button of periodSwitch.querySelectorAll("[data-period]")) {
    button.setAttribute("aria-pressed", String(button.dataset.period === period));
  }
  syncUrl();
  render();
}

function applyLive(payload) {
  if (!payload?.q || !state.snapshot) return;
  for (const stock of state.snapshot.stocks) {
    const row = payload.q[stock.id];
    if (!row) continue;
    const [p, chg, cap, capKrw, tv, at, st] = row;
    if (stock.q?.at && at && Date.parse(at) < Date.parse(stock.q.at)) continue;
    stock.q = { ...stock.q, p, chg, cap, capKrw, tv, at, st };
  }
  render();
}

function restoreQuotes(cloud) {
  for (const stock of state.snapshot.stocks) stock.q = structuredClone(baseQuotes[stock.id]);
  if (cloud) applyLive(cloud);
  else render();
}

function bind() {
  periodSwitch.addEventListener("click", (event) => {
    const button = event.target.closest("[data-period]");
    if (button) selectPeriod(button.dataset.period);
  });
  searchInput.value = state.query;
  searchInput.addEventListener("input", () => {
    state.query = searchInput.value.trim();
    syncUrl();
    render();
  });
  filterNote.addEventListener("click", (event) => {
    if (!event.target.closest("[data-clear]")) return;
    state.query = "";
    searchInput.value = "";
    syncUrl();
    render();
  });
  rankList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-jump]");
    if (!button) return;
    let target = $(`links-${button.dataset.jump}`);
    if (!target) {
      state.query = "";
      searchInput.value = "";
      syncUrl();
      render();
      target = $(`links-${button.dataset.jump}`);
    }
    target?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  });
  // 실시간 갱신으로 다시 그려도 사용자가 펼치거나 접은 관련 종목은 그대로 둔다.
  // 그리면서 열린 상태로 만든 칸도 toggle을 보내므로, 그린 상태와 같은 toggle은 사용자 조작이 아니다.
  groupsRoot.addEventListener("toggle", (event) => {
    const details = event.target.closest?.("details[data-group]");
    if (!details || details.open === (details.dataset.renderedOpen === "1")) return;
    details.dataset.renderedOpen = details.open ? "1" : "0";
    const group = details.dataset.group;
    if (details.open) { state.openRelated.add(group); state.closedRelated.delete(group); }
    else { state.closedRelated.add(group); state.openRelated.delete(group); }
  }, true);
}

async function main() {
  initTheme();
  for (const button of periodSwitch.querySelectorAll("[data-period]")) {
    button.setAttribute("aria-pressed", String(button.dataset.period === state.period));
  }
  const [meta, snapshot, positions, links] = await Promise.all([
    loadJson("data/meta.json").catch(() => ({})),
    loadJson("data/snapshot.json"),
    loadJson("data/positions.json").catch(() => null),
    loadJson("data/links.json"),
  ]);
  state.snapshot = snapshot;
  state.positions = positions;
  state.links = links;
  state.byId = new Map(snapshot.stocks.map((stock) => [stock.id, stock]));
  baseQuotes = Object.fromEntries(snapshot.stocks.map((stock) => [stock.id, structuredClone(stock.q)]));
  bind();
  render();
  startQuoteFeed(meta.live, {
    onQuotes: (payload) => applyLive(payload),
    onRelayLost: restoreQuotes,
    onUnavailable: () => {},
  });
}

main().catch((error) => {
  groupsRoot.innerHTML = `<p class="empty">${esc(error.message)}</p>`;
});
