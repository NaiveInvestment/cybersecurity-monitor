import { readRecentNews, renderTopNews } from "./lib/top-news.js";
import { esc, fmtKst, fmtPct, fmtEok, initTheme, loadJson, signClass } from "./common.js";

import { tradeMarket, premarket, intervalReturn, filingsMap, publicIntervals } from "./lib/trading-market.js";
import { listingPriceLabel } from "./lib/quote-status.js";
import { startQuoteFeed } from "./lib/quote-feed.js";
import { relatedNews } from "./lib/trading-news.js";
import { timelineNumber } from "./lib/financial-timeline.js";

let stocks=[], live, filings=new Map(), meta, readIntervals, readNews;
let sortKey="rate", descending=true, headMarkup="";
initTheme();
const el = id => document.getElementById(id);
const periods = [5, 15, 30, 60];
const won = new Intl.NumberFormat("ko-KR");
const exact = value => value == null ? "자료 부족" : won.format(value) + "원";
const time = iso => iso ? fmtKst(iso) : "확인 중";
const known = new Map();
const fresh = new Map();
let period = 5, quotes, news, previousUrls, limit = 30;
let quotesHtml = "", newsHtml = "";
// The trading universe starts with the domestic cybersecurity roster. These diversified
// companies are covered on the research pages for their subsidiary or secondary products.
const diversifiedIds = new Set(["047560", "115500", "317120", "049480"]);
let tradingIds = new Set(), quantumIds = new Set();
const filterKey = "trading-board-filters-v1";
const amountInput = el("min-amount"), capInput = el("min-cap"), scopeInput = el("rank-scope");
function saveFilters() {
  try { localStorage.setItem(filterKey, JSON.stringify([scopeInput.value, amountInput.value])); } catch {}
}
try {
  const [scope, amount] = JSON.parse(localStorage.getItem(filterKey)) || [];
  if (scope === "quantum") scopeInput.value = scope;
  if (typeof amount === "string" && Number.isFinite(Number(amount)) && Number(amount) >= 0) amountInput.value = amount;
} catch {}
function meetsFloor(value, minimum) {
  return !(minimum > 0) || (Number.isFinite(value) && value >= minimum);
}

function storeStocks(stocks) {
  if (stocks.length === known.size && stocks.every(s => known.get(s.code) === s.name)) return;
  const selected = el("stock-filter").value;
  known.clear();
  for (const { code, name } of stocks) known.set(code, name);
  el("stock-filter").innerHTML = '<option value="">전체 종목</option>' + [...known]
    .sort((a, b) => a[1].localeCompare(b[1], "ko"))
    .map(([code, name]) => '<option value="' + esc(code) + '">' + esc(name) + '</option>').join("");
  el("stock-filter").value = known.has(selected) ? selected : "";
}

const periodsShown = () => el("compare-all").checked ? periods : [period];
const quoteColumns = [
  ["name","종목"], ["price","현재가"], ["chg","등락률"], ["cap","시가총액"], ["tv","거래대금"]
];
const returnColumns = [
  ["w1","1W"], ["m1","1M"], ["m3","3M"], ["ytd","YTD"], ["dd","52주 고점 대비"]
];
const ranges = [["current","거래대금"],["rate","대금 증감률"],["intraday","주가 수익률"]];
const financial = [["revTtm","매출"],["opTtm","영업이익"]];
const retKeys = new Set(["w1","m1","m3","ytd","dd","intraday"]);
const formatRate = (v, digits=1) => v == null ? "—" : fmtPct(v,digits);
const eok = v => v == null ? "—" : fmtEok(v);
function addedAmount(value) {
  if (value == null) return "—";
  if (value === 0) return "0억";
  const v = value / 1e8;
  if (v < 0.1) return "0.1억 미만";
  return "+" + v.toLocaleString("ko-KR", { maximumFractionDigits:1 }) + "억";
}
function columns() {
  return [...quoteColumns, ...periodsShown().flatMap(m => ranges.map(([key,label]) => [key,label,m])), ...returnColumns, ...financial];
}
const labelPeriod = m => m === 60 ? "1시간" : m+"분";
function heat(v) {
  if (!Number.isFinite(v) || Math.abs(v) < .05) return "";
  const a = Math.abs(v);
  return ` class="trade-return ${v>0?"return-positive":"return-negative"}" data-strength="${(12+88*a/(a+35)).toFixed(2)}"`;
}
function val(row, key, m) {
  if (m) {
    const w = row.windows?.[periods.indexOf(m)];
    return key === "intraday" ? intervalReturn(row.market,w,quotes?.asOf) : w?.[key];
  }
  if (key === "name") return row.name;
  return row.market[key];
}
function header() {
  const group = (n,label) => `<th scope="colgroup" colspan="${n}">${label}</th>`;
  const groups = group(4,"시세")+
    periodsShown().map(m=>group(3,"최근 "+labelPeriod(m))).join("")+group(5,"수익률")+group(2,"TTM 실적 (억원)");
  const h = columns().map(([key,label,m]) => {
    const active = sortKey===key && (!m || m===period);
    const sort = active ? ` aria-sort="${descending?"descending":"ascending"}"` : "";
    const span = key === "name" ? ' rowspan="2"' : "";
    return `<th scope="col"${span} data-key="${key}"${m?` data-col="${m}"`:""}${sort}><button type="button" data-order="${key}"${m?` data-period="${m}"`:""}>${key==="dd"?"52주 <br>고점 대비":label}</button></th>`;
  });
  const [name, ...metrics] = h;
  const next = `<tr class="groups">${name}${groups}</tr><tr class="cols">${metrics.join("")}</tr>`;
  if (el("rank-head").innerHTML !== next && headMarkup !== next) { el("rank-head").innerHTML = next; headMarkup = next; }
}
const rankScroll = document.querySelector(".rank-scroll");
const rankPan = document.querySelector(".rank-pan");
const rankTable = el("rank");
const rankHead = el("rank-head");

// The horizontal scroll container cannot natively pin its header to the page.
function pinRankHeader() {
  if (rankPan.hidden) return;
  const bounds = rankScroll.getBoundingClientRect();
  const offset = Math.max(0, Math.min(rankPan.offsetHeight - bounds.top, rankTable.offsetHeight - rankHead.offsetHeight));
  rankHead.style.setProperty("--rank-head-y", offset + "px");
}
function sizeRankPan() {
  rankPan.hidden = rankScroll.scrollWidth <= rankScroll.clientWidth + 1;
  if (!rankPan.hidden) {
    rankPan.firstElementChild.style.width = rankScroll.scrollWidth + "px";
    rankPan.scrollLeft = rankScroll.scrollLeft;
  }
  pinRankHeader();
}
rankPan.addEventListener("scroll", () => { if (rankScroll.scrollLeft !== rankPan.scrollLeft) rankScroll.scrollLeft = rankPan.scrollLeft; });
rankScroll.addEventListener("scroll", () => { if (rankPan.scrollLeft !== rankScroll.scrollLeft) rankPan.scrollLeft = rankScroll.scrollLeft; });
window.addEventListener("scroll", pinRankHeader, { passive:true });
const rankSize = new ResizeObserver(sizeRankPan);
for (const element of [rankTable, rankScroll, rankHead, document.querySelector(".rank-filters"), document.querySelector(".trade-tools"), el("wire-strip")]) rankSize.observe(element);

function renderRank() {
  document.querySelectorAll("[data-min]").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.min === period)));
  header();
  el("amount-label").textContent = labelPeriod(period) + " 거래대금";
  if (!stocks.length) return;
  const windows = new Map((quotes?.rows || []).map(r=>[r.code,r.windows]));
  const pre = premarket(live);
  const scope = scopeInput.value;
  const minAmount = amountInput.valueAsNumber, minCap = capInput.valueAsNumber;
  const scoped = scope === "quantum" ? stocks.filter(s => quantumIds.has(s.id)) : stocks;
  const rows = scoped.map(s=>({code:s.id,name:s.name,listingDate:s.listingDate,market:tradeMarket(s,live,pre,filings.get(s.id)),
    windows:windows.get(s.id)})).filter(row =>
      meetsFloor(val(row,"current",period) / 1e8, minAmount) && meetsFloor(row.market.cap,minCap));
  const countLabel = rows.length + " / " + scoped.length + "종목";
  if (el("rank-count").textContent !== countLabel) el("rank-count").textContent = countLabel;
  const sortPeriod = ranges.some(([k])=>k===sortKey) ? period : null;
  rows.sort((a,b)=>{
    const x=val(a,sortKey,sortPeriod), y=val(b,sortKey,sortPeriod);
    if (x==null || y==null) return Number(x==null)-Number(y==null) || a.name.localeCompare(b.name,"ko");
    const d=typeof x==="string" ? x.localeCompare(y,"ko") : x-y;
    return (descending?-d:d) || a.name.localeCompare(b.name,"ko");
  });
  const selected = el("stock-filter").value;
  const cols=columns();
  const html = rows.map(row=>"<tr>"+cols.map(([key,,m])=>{
    const v=val(row,key,m);
    if(key==="name") return `<th scope="row"><button type="button" data-stock="${esc(row.code)}" aria-pressed="${row.code===selected}" title="관련 뉴스 보기">${esc(row.name)}</button></th>`;
    const w=m?row.windows?.[periods.indexOf(m)]:null;
    const attr=` data-field="${key}"${m?` data-minutes="${m}"`:""}`;
    if(retKeys.has(key)) {
      const tip=key==="intraday"&&w?.baseAt ? ` title="${time(w.baseAt)} 분봉 종가 ${won.format(w.basePrice)}원 대비"`:"";
      return `<td${attr}${heat(v)}${tip}>${formatRate(v,key==="intraday"?2:1)}</td>`;
    }
    if(key==="current" || key==="rate") {
      const tip = "구간 " + exact(w?.current) + " / 직전 " + exact(w?.previous);
      return `<td${attr} class="${key==="rate"?signClass(v):""}" title="${esc(tip)}">${key==="current"?addedAmount(v):formatRate(v)}</td>`;
    }
    if(key==="chg") return `<td${attr} class="${signClass(v)}">${formatRate(v,2)}</td>`;
    let display = v == null ? "—" : won.format(v);
    if(key==="price" && v == null && row.listingDate) display=esc(listingPriceLabel(row.listingDate));
    if(key==="cap"||key==="tv") display=eok(v);
    if(key==="revTtm"||key==="opTtm") display=timelineNumber(v);
    const tip=key==="price"&&row.market.at ? ` title="${time(row.market.at)} 시세"`:"";
    return `<td${attr}${tip}${key==="opTtm"&&v<0?' class="neg"':""}>${display}</td>`;
  }).join("")+"</tr>").join("") || '<tr><td class="filter-empty" colspan="'+cols.length+'">조건에 맞는 종목이 없습니다.</td></tr>';
  if (html !== quotesHtml) {
    const focused = document.activeElement?.dataset.stock;
    el("rank-body").innerHTML = quotesHtml = html;
    for (const cell of el("rank-body").querySelectorAll("[data-strength]")) cell.style.setProperty("--strength",cell.dataset.strength+"%");
    if (focused) el("rank-body").querySelector('[data-stock="' + focused + '"]')?.focus({ preventScroll:true });
  }
}
function renderNews() {
  if (!news) return;
  renderTopNews(el("wire-strip"), news.articles);
  const code = el("stock-filter").value;
  const filtered = news.articles.filter(a => !code || a.codes.includes(code));
  const html = filtered.slice(0, limit).map(a => {
    const isFresh = Date.now() - (fresh.get(a.url) || 0) < 90_000;
    const tags = a.codes.map(c => known.get(c) || c).join(", ");
    return `<li><div class="meta"><span class="companies">${esc(tags)}</span><time datetime="${esc(a.publishedAt)}">${time(a.publishedAt)}</time><span>${esc(a.source)}</span>${isFresh ? '<span class="fresh">새 기사</span>' : ""}</div><a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${esc(a.title)}</a></li>`;
  }).join("") || "<li>최근 피드에 이 종목의 기사가 없습니다.</li>";
  if (html !== newsHtml) {
    const link = el("articles").contains(document.activeElement) && document.activeElement.href;
    el("articles").innerHTML = newsHtml = html;
    if (link) [...el("articles").querySelectorAll("a")].find(a => a.href === link)?.focus({ preventScroll:true });
  }
  el("more-news").hidden = filtered.length <= limit;
}

function changeStock(code) {
  el("stock-filter").value = code;
  limit = 30;
  el("articles").parentElement.scrollTop = 0;
  renderRank();
  renderNews();
}
document.querySelector(".periods").addEventListener("click", event => {
  if (!event.target.dataset.min) return;
  period = +event.target.dataset.min;
  renderRank();
});
el("sort").addEventListener("change", () => {sortKey=el("sort").value;descending=true;renderRank();});
for (const input of [scopeInput, amountInput, capInput]) {
  input.addEventListener("input", () => {
    if (!amountInput.validity.valid || !capInput.validity.valid) return;
    saveFilters();
    renderRank();
  });
}
el("reset-filters").addEventListener("click", () => {
  amountInput.value = capInput.value = "";
  scopeInput.value = "all";
  saveFilters();
  renderRank();
});
el("compare-all").addEventListener("change",renderRank);
el("rank-head").addEventListener("click",e=>{
  const b=e.target.closest("[data-order]"); if(!b)return;
  const m=Number(b.dataset.period)||period;
  descending=sortKey===b.dataset.order&&m===period ? !descending : b.dataset.order!=="name";
  period=m; sortKey=b.dataset.order;
  if (![...el("sort").options].some(o=>o.value===sortKey)) el("sort").add(new Option(b.textContent.trim()+"순",sortKey));
  el("sort").value=sortKey; renderRank();
});
el("stock-filter").addEventListener("change", () => changeStock(el("stock-filter").value));
el("rank-body").addEventListener("click", event => {
  const button = event.target.closest("[data-stock]");
  if (!button) return;
  changeStock(button.dataset.stock);
  el("company-news").scrollIntoView({ block:"nearest" });
});
el("more-news").addEventListener("click", () => { limit += 30; renderNews(); });

async function updateQuotes() {
  try {
    const packet = await readIntervals();
    const next = { ...packet, rows: packet.rows.filter(row => tradingIds.has(row.code)) };
    if (!quotes || Date.parse(next.asOf) >= Date.parse(quotes.asOf)) quotes=next;
    renderRank();
    const count = quotes.rows.filter(r => r.available).length;
    const prefix = Date.now() - Date.parse(quotes.asOf) > 5 * 60_000 ? "마지막 자료 " : "";
    el("quote-status").textContent = prefix + time(quotes.asOf) + " 직전까지 (한국시간), " + count + "/" + quotes.rows.length + "종목";
  } catch {
    el("quote-status").textContent = "체결 조회 지연, " + (quotes ? time(quotes.asOf) + " 직전까지의 자료 표시" : "다시 확인 중");
  }
}
async function updateNews() {
  try {
    const packet = await readNews();
    news = { ...packet, articles: packet.articles.map(article => ({
      ...article, codes: article.codes.filter(code => tradingIds.has(code))
    })).filter(article => article.codes.length) };
    const urls = new Set(news.articles.map(a => a.url));
    for (const url of urls) if (previousUrls && !previousUrls.has(url)) fresh.set(url, Date.now());
    for (const [url, added] of fresh) if (Date.now() - added >= 90_000) fresh.delete(url);
    previousUrls = urls;
    renderNews();
    const delayed = Date.now() - Date.parse(news.savedAt) > 15 * 60_000;
    const checked = new Date().toLocaleTimeString("ko-KR", { timeZone:"Asia/Seoul", hour12:false });
    el("news-status").textContent = news.public ?
      (news.bundled ? "저장 뉴스 "+time(news.savedAt)+" / " : "공개 뉴스 피드 / ")+"확인 "+checked :
      (delayed ? "피드 갱신 지연, " : "") + "피드 저장 " + time(news.savedAt) + " / 확인 " + checked;
  } catch {
    if (!news) el("wire-strip").querySelector("ol").textContent = "뉴스를 다시 확인하는 중입니다.";
    el("news-status").textContent = "뉴스 조회 지연, " + (news ? time(news.savedAt) + " 저장분 표시" : "다시 확인 중");
  }
}

function poll(update, interval) {
  let busy = false;
  async function refresh() {
    if (busy || document.hidden) return;
    busy = true;
    try { await update(); } finally { busy = false; }
  }
  void refresh();
  setInterval(refresh, interval);
  document.addEventListener("visibilitychange", refresh);
}
async function baseline() {
  const [snapshot, quantum, pos, extraFilings] = await Promise.all([loadJson("data/snapshot.json"),
    loadJson("data/quantum-snapshot.json").catch(()=>null),loadJson("data/positions.json").catch(()=>null),
    loadJson("data/quantum-filings.json").catch(()=>null)]);
  stocks = snapshot.stocks.filter(s => s.kind === "KR" && !diversifiedIds.has(s.id));
  tradingIds = new Set(stocks.map(s => s.id));
  if (quantum) quantumIds = new Set(quantum.stocks.map(s => s.id).filter(id => tradingIds.has(id)));
  storeStocks(stocks.map(s=>({code:s.id,name:s.name})));
  if (pos) filings = new Map([...filingsMap(pos), ...(extraFilings?.period === pos.period ? filingsMap(extraFilings) : [])]);
  el("market-source").textContent = "시세 및 기간 수익률은 종목표 기준, 구간 체결대금은 다음금융 기준. " +
    (pos?.period ? "TTM은 OpenDART "+pos.period+" 기준." : "TTM 공시 자료 확인 중.");
  renderRank();
}
async function publicNews() {
  const { feed, bundled } = await readRecentNews(meta);
  if (!Array.isArray(feed.items) || !stocks.length) throw Error("뉴스 준비 중");
  const scope=stocks.map(s=>({code:s.id,name:s.name}));
  return {savedAt:feed.updatedAt, articles:relatedNews(feed.items,scope),stocks:scope, public:true, bundled};
}
async function start() {
  meta=await loadJson("data/meta.json");
  const local=Boolean(meta.live?.url);
  readIntervals=local?()=>loadJson("trading-quotes.json"):publicIntervals(meta, () => stocks.map(s=>s.id));
  readNews=local?()=>loadJson("trading-news.json"):publicNews;
  await baseline().catch(()=>{});
  startQuoteFeed(meta.live,{
    onQuotes:payload=>{live=payload;renderRank();},onRelayLost:payload=>{live=payload;renderRank();},onUnavailable:()=>{}
  });
  poll(updateQuotes,20000);
  poll(updateNews,local?5000:30000);
  setInterval(()=>{if(!document.hidden)void baseline().catch(()=>{});}, 300000);
}
renderRank();
start().catch(()=>{ el("quote-status").textContent="시세 연결 대기 중";setTimeout(()=>location.reload(),15000); });