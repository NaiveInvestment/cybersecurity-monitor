import { startStockHeadlines } from "./lib/top-news.js";
import { createSectorCatalog, stocksForSectors } from "./lib/sector-filters.js";
import { drawSectorBoard, sectorSingleColumn } from "./lib/sector-board.js";
import { stockDisplayName, stockListing, stockSearchTerms } from "./lib/stock-label.js";
import { stockScore, bindScores } from "./lib/stock-scores.js";
// 종목 페이지: 스냅샷을 그리고, 배포본에서는 live 브랜치의 시세를 덧씌운다.
import { capWeightedReturn, pct, valuation, mean } from "./lib/calc.js";
import { startQuoteFeed } from "./lib/quote-feed.js";
import { acceptsListingQuote, listingPriceLabel, quoteMarket, isNxtPremarket, quoteStatus, selectNxtPremarket } from "./lib/quote-status.js";
import { financialRow, annualValuation, filingSummary } from "./lib/financials.js";
import {timelinePeriods,timelineValues,timelineNumber,trendSvg} from "./lib/financial-timeline.js";
import { esc, fmtEok, fmtLocalMillion, fmtPrice, fmtPct, signClass, fmtKst, loadJson, initTheme } from "./common.js";
import { startMarketActivity, updateMarketActivity } from "./market-activity.js";
import { bindMarketWarnings, compactMarketWarning, marketWarningBadge, showMarketWarnings, updateMarketWarningPrices } from "./lib/market-warnings.js";

import { acceptUsQuote, latestUsExtended, isUsExtendedOpen } from "./lib/us-session.js";

const quantumPage = document.body.dataset.universe === "quantum";
const snapshotFile = quantumPage ? "data/quantum-snapshot.json" : "data/snapshot.json";
const state = { view: "KR", cur: "krw", query: "", segs: new Set(), sectorOrder: "", sectorKind: quantumPage ? "technology" : "business", sort: { key: "cap", dir: "desc" }, livePayload: null, liveRev: null, liveSource: null };
// 방금 값이 바뀐 종목. 현재가 칸을 한 번 반짝이게 한다.
const flash = new Map();
let snapshot = null;
let meta = null;
let financials = null;
let kpiWeight = "cap";
let filingPeriod = null;
let filings = new Map();
let treasuryShares = null;
let marketWarnings = null;
let shortBalance = null;
let shortHeat = null;
let shortHeatRequest = null;
let horizon = "threeMonth";
let baseQuotes = {};
let sectorCatalog;
const currentSectorGroups = () => state.sectorKind === "technology" && quantumPage ? sectorCatalog.technologies : sectorCatalog.sectors;

async function loadSectorCatalog(primary) {
  const [quantum, links] = quantumPage ? [primary, null] : await Promise.all([
    loadJson("data/quantum-snapshot.json").catch(() => null), loadJson("data/links.json").catch(() => null),
  ]);
  return createSectorCatalog(primary, quantum, links, quantumPage);
}

const $ = (selector) => document.querySelector(selector);
const narrow = window.matchMedia("(max-width: 640px)");
const press = (container, attribute, value) => container.querySelectorAll("button").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset[attribute] === value)));

// 화면에 쓰는 파생값. 금액은 원화 환산(억원)과 현지 통화(국내 억원, 해외 백만)를 함께 들고 있다.
function derive(stock) {
  const q = stock.q || {};
  const b = stock.b || {};
  const f = stock.f || null;
  const ttm = stock.kind === "KR" ? filings.get(stock.id) : f;
  const fx = snapshot.fx[stock.cur];
  const toEok = (value) => (value == null ? null : stock.kind === "KR" ? value : fx ? (value * fx) / 100 : null);
  const value = valuation(q.cap, ttm);
  return {
    price: q.p ?? null, chg: q.chg ?? null, tv: q.tv ?? null,
    cap: q.capKrw ?? toEok(q.cap), capLocal: q.cap ?? null,
    w1: pct(q.p, b.w1), m1: pct(q.p, b.m1), m3: pct(q.p, b.m3), ytd: pct(q.p, b.ytd), y1: pct(q.p, b.y1),
    dd: b.hi52 != null && q.p != null ? pct(q.p, Math.max(b.hi52, q.p)) : null,
    ym: f?.ym ?? null, yoy: f?.yoy ?? null, opm: ttm?.opm ?? null,
    rev: toEok(f?.rev), revLocal: f?.rev ?? null,
    revTtm: toEok(ttm?.revTtm), revTtmLocal: ttm?.revTtm ?? null,
    opTtm: toEok(ttm?.opTtm), opTtmLocal: ttm?.opTtm ?? null,
    niTtm: toEok(ttm?.niTtm), niTtmLocal: ttm?.niTtm ?? null,
    psr: value.psr, per: value.per,
  };
}

function money(stock, d, key) {
  const value = state.cur === "krw" || stock.kind === "KR" ? fmtEok(d[key]) : fmtLocalMillion(d[key + "Local"], stock.cur);
  if (stock.f?.ttmSource && key.endsWith("Ttm")) {
    return '<span title="' + esc(stock.f.ttmYm + ' 기준 기업 공시') + '">' + value + '</span>';
  }
  return value;
}

function periodReturnCell(value) {
  const html = fmtPct(value);
  const shown = Number.isFinite(value) ? Number(value.toFixed(1)) : null;
  if (shown === null || shown === 0) return { html, cls: shown === null ? "na" : "" };
  const magnitude = Math.abs(shown);
  const strength = 12 + (88 * magnitude) / (magnitude + 35);
  return {
    html,
    cls: `return-cell ${value > 0 ? "return-positive" : "return-negative"}`,
    returnStrength: strength.toFixed(2),
  };
}

function spark(stock) {
  const points = stock.f?.spark || [];
  if (points.length < 2) return "-";
  const max = Math.max(...points.map((point) => point.v));
  if (!(max > 0)) return "-";
  const label = points.map((point) => `${point.ym.slice(2).replace("-", ".")} ${point.v.toLocaleString("ko-KR")}`).join(", ");
  const bars = points.map((point, index) => {
    const height = Math.max(1, Math.round((point.v / max) * 16));
    return `<rect x="${index * 9}" y="${16 - height}" width="7" height="${height}"${index === points.length - 1 ? ' class="last"' : ""}></rect>`;
  }).join("");
  return `<svg class="spark" width="${points.length * 9 - 2}" height="16" viewBox="0 0 ${points.length * 9 - 2} 16" role="img" aria-label="분기 매출 ${esc(label)}"><title>분기 매출(${esc(stock.f.unit === "억원" ? "억원" : `${stock.f.unit} 백만`)}): ${esc(label)}</title>${bars}</svg>`;
}

const pctCell = (value) => ({ html: fmtPct(value), cls: signClass(value) });
const balanceRatio = row => Number.isFinite(row?.ratio) ? row.ratio : null;
const balanceLabel = ratio => ratio > 0 && ratio < 0.005 ? "&lt;0.01%" : `${ratio.toFixed(2)}%`;
const balanceWon = amount => `${(amount / 100000000).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}억원`;

function showShortBalance(stock) {
  const row = shortBalance?.stocks?.[stock.id];
  if (balanceRatio(row) === null) return;
  const dialog = $("#short-balance-dialog");
  dialog.dataset.stockId = stock.id;
  dialog.querySelector("h2").textContent = `${stock.name} 공매도 순보유잔고`;
  dialog.querySelector("[data-short-balance-detail]").innerHTML = `
    <p class="short-balance-date">KRX ${esc(shortBalance.asOf)} 기준</p>
    <dl>
      <div><dt>시가총액 대비</dt><dd>${balanceLabel(row.ratio)}</dd></div>
      <div><dt>잔고 금액</dt><dd>${balanceWon(row.amount)}</dd></div>
      <div><dt>같은 날 시가총액</dt><dd>${balanceWon(row.cap)}</dd></div>
      <div><dt>잔고 수량</dt><dd>${row.shares.toLocaleString("ko-KR")}주</dd></div>
    </dl>`;
  if (!dialog.open) dialog.showModal();
}

function priceCell(stock, price, session, at, shortLabel, direction) {
  if (price == null && stock.listingDate) return { html: esc(listingPriceLabel(stock.listingDate)) };
  const stamp = at && fmtKst(at);
  const today = stamp && stamp.slice(0, 5) === fmtKst(Date.now()).slice(0, 5);
  const when = stamp ? (today ? stamp.slice(6) : stamp.slice(0, 5).replace("-", "/")) : "";
  const caption = when ? `<small class="quote-session">${esc([shortLabel, when].filter(Boolean).join(" "))}</small>` : "";
  const title = [session, stamp && `마지막 체결 ${stamp} KST`, stock.provider === "yahoo" ? "Yahoo Finance에서 열기" : "네이버 금융에서 열기"].filter(Boolean).join(", ");
  return { html: `<a class="quote" href="${esc(stock.url)}" target="_blank" rel="noopener" title="${esc(title)}">${fmtPrice(price, stock.cur)}${caption}</a>`,
    cls: direction ? "flash-" + direction : "" };
}

let GROUPS = [
  { id: "id", label: "종목" }, { id: "quote", label: "시세" }, { id: "ret", label: "수익률" },
  { id: "fin", label: "실적 (최근 확정 분기, 직전 4개 분기 합계)" }, { id: "val", label: "밸류" },
];

let COLUMNS = [
  { key: "name", group: "id", label: "종목", cls: "name", sort: stockDisplayName,
    cell: (s) => quantumPage && s.evidence
      ? { html: `<a class="stock" href="${esc(s.evidence)}" target="_blank" rel="noopener" title="${esc(s.desc)}" aria-label="${esc(s.name)}, ${esc(s.desc)}, 근거 보기">${esc(s.name)}</a>` }
      : s.kind === "GL"
        ? { cls: "overseas-name", html: `<span class="stock" lang="en" title="${esc(stockDisplayName(s))}, ${esc(s.name)}, ${esc(s.desc)}">${esc(stockDisplayName(s))}</span><span class="code">${esc(stockListing(s))}</span>` }
        : { html: `<span class="stock" title="${esc(s.name)}, ${esc(s.market)}, ${esc(s.desc)}">${esc(s.name)}</span>` } },
  { key: "score", group: "id", label: "점수", cls: "stock-score", sort: s => stockScore(s.id),
    cell: s => ({ html: `<button type="button" class="score-entry" data-edit-score="${esc(s.id)}" aria-label="${esc(stockDisplayName(s))} 점수">${stockScore(s.id) ?? "–"}</button>` }) },
  { key: "marketWarning", group: "monitor", label: "시장경보", cls: "market-warning-cell",
    title: "KRX 공시와 종가 기준 가격 요건", sort: (s) => s.kind === "KR" ? stockWarningBadge(s).rank : null,
    cell: (s) => {
      if (s.kind !== "KR") return { html: "" };
      const badge = stockWarningBadge(s);
      const label = compactMarketWarning(badge);
      const title = [badge.label, badge.detail, badge.progress, badge.hint].filter(Boolean).join(" / ");
      return { html: `<button type="button" class="market-warning-chip is-${badge.tone}" data-market-warning="${esc(s.id)}"
        title="${esc(title)}" aria-label="${esc(s.name + ", " + title + ", 상세 보기")}">${esc(label)}</button>` };
    } },
  { key: "shortBalance", group: "monitor", label: "공매도<br>잔고율", cls: "stock-short-balance",
    title: "KRX 공매도 순보유잔고 금액 ÷ 같은 기준일 시가총액",
    sort: stock => balanceRatio(shortBalance?.stocks?.[stock.id]),
    cell: stock => {
      if (stock.kind !== "KR") return { html: "" };
      const ratio = balanceRatio(shortBalance?.stocks?.[stock.id]);
      if (ratio === null) return { html: `<span class="na" title="${esc(shortBalance?.asOf ? shortBalance.asOf + " KRX 공개 잔고 없음" : "KRX 자료 수신 대기")}">–</span>` };
      return { html: `<button type="button" class="short-balance-value" data-short-balance="${esc(stock.id)}"
        title="${esc(shortBalance.asOf)} 기준 잔고 금액 보기" aria-label="${esc(stock.name)} 공매도 잔고율 ${balanceLabel(ratio)}, 상세 보기">${balanceLabel(ratio)}</button>` };
    },
  },
  { key: "price", group: "quote", label: "현재가", sort: (s, d) => d.price,
    cell: (s, d) => priceCell(s, d.price, d.nxt ? "NXT 프리마켓" : d.session, d.at, d.ext ? "시간외" : d.session, flash.get(s.id)) },
  { key: "chg", group: "quote", label: "등락률", sort: (s, d) => d.chg, cell: (s, d) => {
    const basis = d.ext ? `직전 정규장 종가 ${fmtPrice(s.q.p, s.cur)} 대비` : d.nxt ? "NXT 프리마켓, 전일 종가 대비" : "";
    return { html: basis ? `<span title="${basis}">${fmtPct(d.chg, 2)}</span>` : fmtPct(d.chg, 2), cls: signClass(d.chg) };
  } },
  { key: "cap", group: "quote", label: "시가총액", sort: (s, d) => d.cap, cell: (s, d) => ({ html: money(s, d, "cap") }) },
  { key: "tv", group: "quote", label: "거래대금", title: "국내 기준: KRX + NXT 당일 누적", sort: (s, d) => d.tv, cell: (s, d) => ({ html: fmtEok(d.tv) }) },
  { key: "w1", group: "ret", label: "1W", sort: (s, d) => d.w1, cell: (s, d) => periodReturnCell(d.w1) },
  { key: "m1", group: "ret", label: "1M", sort: (s, d) => d.m1, cell: (s, d) => periodReturnCell(d.m1) },
  { key: "m3", group: "ret", label: "3M", sort: (s, d) => d.m3, cell: (s, d) => periodReturnCell(d.m3) },
  { key: "ytd", group: "ret", label: "YTD", sort: (s, d) => d.ytd, cell: (s, d) => periodReturnCell(d.ytd) },
  { key: "dd", group: "ret", label: "52주<br>고점 대비", cls:"drawdown", sort: (s, d) => d.dd, cell: (s, d) => periodReturnCell(d.dd) },
  { key: "ym", group: "fin", label: "분기", sort: (s, d) => d.ym, cell: (s, d) => ({ html: d.ym ? d.ym.slice(2).replace("-", ".") : "-", cls: "per" }) },
  { key: "rev", group: "fin", label: "분기<br>매출", sort: (s, d) => d.rev, cell: (s, d) => ({ html: money(s, d, "rev") }) },
  { key: "yoy", group: "fin", label: "매출<br>YoY", sort: (s, d) => d.yoy, cell: (s, d) => pctCell(d.yoy) },
  { key: "revTtm", group: "fin", label: "매출<br>TTM", sort: (s, d) => d.revTtm, cell: (s, d) => ({ html: money(s, d, "revTtm") }) },
  { key: "opTtm", group: "fin", label: "영업이익<br>TTM", sort: (s, d) => d.opTtm, cell: (s, d) => ({ html: money(s, d, "opTtm"), cls: d.opTtm < 0 ? "neg" : "" }) },
  { key: "opm", group: "fin", label: "영업이익률", sort: (s, d) => d.opm, cell: (s, d) => ({ html: d.opm == null ? "-" : `${d.opm.toFixed(1)}%`, cls: d.opm < 0 ? "neg" : "" }) },
  { key: "spark", group: "fin", label: "분기 매출<br>추이", cell: (s) => ({ html: spark(s) }) },
  { key: "psr", group: "val", label: "PSR", sort: (s, d) => d.psr, cell: (s, d) => ({ html: d.psr == null ? "-" : d.psr.toFixed(1) }) },
  { key: "per", group: "val", label: "PER", sort: (s, d) => (typeof d.per === "number" ? d.per : null),
    cell: (s, d) => ({ html: d.per == null ? '<span title="자료 없음">-</span>' : d.per === "N/M" ? '<span title="최근 4개 분기 순이익이 0 이하라 PER 계산 제외">-</span>' : d.per >= 100 ? Math.round(d.per).toLocaleString("ko-KR") : d.per.toFixed(1), cls: d.per === "N/M" ? "na" : "" }) },
];
const BASE_COLUMNS = COLUMNS.filter(column => column.group !== "monitor");
const MONITOR_COLUMNS = COLUMNS.filter(column => column.group === "monitor");
const BASE_GROUPS = GROUPS.map(g=>({...g}));
const monitorGroup = { id: "monitor", label: "경보와 수급" };

const foreignGroups = ["id", "quote", "fin", "ret", "val"].map(id => BASE_GROUPS.find(group => group.id === id));
const foreignColumns = foreignGroups.flatMap(group => BASE_COLUMNS.filter(column => column.group === group.id));

function treasuryColumn(group) {
  const shareCounts = (stock) => treasuryShares?.stocks?.[stock.id];
  return {
    key: "treasury", group, label: "자사주", cls: "ttm-summary treasury",
    title: "분기 말 자기주식 수 ÷ 발행주식 수, 비율을 누르면 공시 원문 열기",
    sort: (stock) => {
      const row = shareCounts(stock);
      return row?.issued > 0 && Number.isInteger(row.treasury) ? row.treasury / row.issued : null;
    },
    cell: (stock) => {
      const row = shareCounts(stock);
      if (!(row?.issued > 0) || !Number.isInteger(row.treasury)) {
        return { html: '<span class="financial-missing" title="분기 말 공시 확인 자료 없음">–</span>' };
      }
      const ratio = (row.treasury / row.issued).toLocaleString("ko-KR", {
        style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2,
      });
      const title = `${esc(row.asOf ?? treasuryShares.asOf)} 기준, 발행주식 ${row.issued.toLocaleString("ko-KR")}주 중 자사주 ${row.treasury.toLocaleString("ko-KR")}주`;
      return { html: `<a class="treasury-value" href="https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${esc(row.receipt)}" target="_blank" rel="noopener noreferrer" title="${esc(title)}" aria-label="${esc(stock.name)} 자사주 ${ratio}. ${esc(title)}. DART 공시">${ratio}</a>` };
    },
  };
}

function financialColumns() {
  const active=!!financials&&state.view==='KR';
  $('#financial-horizon').closest('label').hidden=!active;
  const domesticBasis = filingPeriod ? `국내 TTM OpenDART ${filingPeriod}` : '국내 TTM 공시 자료 없음';
  const baseNote = state.view === 'GL' ? '해외 실적은 최근 확정 분기와 TTM'
    : state.view === 'ALL' ? `${domesticBasis}, 해외 실적은 기업 공시, 네이버 금융, Yahoo Finance 기준`
    : domesticBasis;
  const financeNote = active
    ? `${baseNote}, 연간 확정 OpenDART, 추정 ConsenDB ${financials.workbookBaseDate}`
    : baseNote;
  const treasuryNote = treasuryShares ? `자사주 DART, 종목별 기준일` : '자사주 자료 없음';
  $('#financial-date').textContent = state.view === 'KR' ? `${financeNote} / ${treasuryNote}` : financeNote;
  if(!active){
    COLUMNS=[
      ...(state.view === "GL" ? foreignColumns : BASE_COLUMNS),
      ...(state.view==='KR'?[treasuryColumn('val')]:[]),
      ...MONITOR_COLUMNS.filter(column => state.view !== 'GL' || column.key !== 'shortBalance'),
    ];
    GROUPS=[...(state.view === "GL" ? foreignGroups : BASE_GROUPS), monitorGroup];
    if(!COLUMNS.some(c=>c.key===state.sort.key&&c.sort))state.sort={key:'cap',dir:'desc'};
    return;
  }
  const byId=new Map(financials.stocks.map(s=>[s.id,s]));
  const periods=timelinePeriods(financials.stocks).filter(p=>Number(p.period.slice(0,4))<=2027);
  const basis={threeMonth:'3M 평균',oneMonth:'1M 평균',highest:'3M 최고'}[horizon];
  const metrics=[{id:'revenue',label:`매출 (억원, ${basis})`,field:'revenue'},{id:'operatingIncome',label:`영업이익 (억원, ${basis})`,field:'operatingIncome'},{id:'parentNetIncome',label:`지배순이익 (억원, ${basis})`,field:'parentNetIncome'},{id:'pe',label:'P/E (배, 현재 시총)',valuation:'pe'},{id:'pb',label:'P/B (배, 현재 시총)',valuation:'pb'},{id:'roe',label:'ROE (%)',valuation:'roe'}];
  GROUPS=[...BASE_GROUPS.filter(g=>!['fin','val'].includes(g.id)),{id:'ttm',label:quantumPage?'TTM 요약 (억원, 배)':'TTM 요약 (억원, 배), 자사주 (%)'},monitorGroup,...metrics.map(m=>({id:m.id,label:m.label}))];
  COLUMNS=BASE_COLUMNS.filter(c=>!['fin','val'].includes(c.group));
  const summary=[{key:'revTtm',label:'매출'},{key:'opTtm',label:'영업이익'},{key:'niTtm',label:'순이익'},{key:'psr',label:'PSR'},{key:'per',label:'PER'}];
  for(const metric of summary)COLUMNS.push({key:metric.key,group:'ttm',label:metric.label,cls:'ttm-summary',sort:(s,d)=>typeof d[metric.key]==='number'?d[metric.key]:null,cell:(s,d)=>{
    const filing = filings.get(s.id);
    const v=d[metric.key],period=filing ? `${filingPeriod}까지 최근 4개 확정 분기` : '확정 분기 자료 없음';
    const note=metric.key==='niTtm'?(filing?.netBasis ?? '순이익'):metric.key==='psr'?'현재 시총 / TTM 매출':metric.key==='per'?`현재 시총 / TTM ${filing?.netBasis ?? '순이익'}`:'최근 4개 확정 분기 합계';
    const ratio=['psr','per'].includes(metric.key);
    const display=ratio&&typeof v==='number'?v.toLocaleString('ko-KR',{minimumFractionDigits:1,maximumFractionDigits:1}):timelineNumber(v);
    return {html:`<span class="ttm-value${ratio?' ttm-ratio':''}${typeof v!=='number'?' ttm-missing':''}" data-summary="${metric.key}" title="OpenDART, ${esc(period)}, ${esc(note)}${v==null?', 자료 없음':v==='N/M'?', 순이익이 0 이하라 PER 계산 제외':''}">${display}</span>`,cls:typeof v==='number'&&v<0?'neg':v==='N/M'?'na':''};
  }});
  COLUMNS.push(treasuryColumn(quantumPage?'monitor':'ttm'), ...MONITOR_COLUMNS);
  const value=(s,d,p,m)=>m.field?financialRow(byId.get(s.id),p.period,horizon)?.[m.field]??null:annualValuation(byId.get(s.id),p.period,d.cap,horizon)[m.valuation];
  for(const m of metrics){
    for(const p of periods)COLUMNS.push({key:`${m.id}-${p.period}`,group:m.id,label:p.label,cls:'financial-year',sort:(s,d)=>{const v=value(s,d,p,m);return typeof v==='number'?v:null;},cell:(s,d)=>{const v=value(s,d,p,m);return {html:`<span class="financial-value ${v==null?'financial-missing':''}" data-metric="${m.id}" data-period="${p.period}" title="${esc(m.label)}, ${p.label}${v==null?', 자료 없음':v==='N/M'?', 이익 또는 자기자본이 0 이하라 계산 제외':''}">${timelineNumber(v)}</span>`,cls:(byId.get(s.id)?.annual?.[p.period]?.kind==='actual'?'actual-cell':'estimate-cell')+(typeof v==='number'&&v<0?' neg':'')};}});
    COLUMNS.push({key:m.id+'-trend',group:m.id,label:'추이',cls:'financial-spark',cell:(s,d)=>({html:trendSvg(periods.map(p=>({period:p.label,value:value(s,d,p,m),forecast:byId.get(s.id)?.annual?.[p.period]?.kind!=='actual'})),m.label)})});
  }
  if(!COLUMNS.some(c=>c.key===state.sort.key&&c.sort))state.sort={key:'cap',dir:'desc'};
}


const normalizeStockQuery = (text) => text.toLowerCase().replace(/\s+/g, "");

function visibleStocks(view = state.view, selected = state.segs) {
  const query = normalizeStockQuery(state.query);
  return stocksForSectors(sectorCatalog, currentSectorGroups(), selected, view).filter((stock) => {
    if (!query) return true;
    return stockSearchTerms(stock).some((text) => normalizeStockQuery(text).includes(query));
  });
}

// 결측은 정렬 방향과 무관하게 항상 맨 아래.
function compare(a, b) {
  const column = COLUMNS.find((item) => item.key === state.sort.key);
  const left = column.sort(a.stock, a.d);
  const right = column.sort(b.stock, b.d);
  if (left == null && right == null) return (b.d.cap ?? -1) - (a.d.cap ?? -1);
  if (left == null) return 1;
  if (right == null) return -1;
  const order = typeof left === "string" ? left.localeCompare(right, "ko") : left - right;
  return state.sort.dir === "asc" ? order : -order;
}

const displayedStockQuote = (stock, premarket) => premarket?.[stock.id]
  ? { ...premarket[stock.id], nxt: true } : stock.q;
const currentPremarket = () => isNxtPremarket(Date.now()) ? state.livePayload?.nxtPre : null;

function stockWarningBadge(stock) {
  return marketWarningBadge(marketWarnings, stock.id, Date.now(), displayedStockQuote(stock, currentPremarket()),
    snapshot.indices[stock.market]?.q, shortHeatEntry(stock.id), stock.market);
}

function renderTable() {
  financialColumns();
  // 좁은 화면에서 부가 열은 column.narrow 설정으로 제어한다.
  const COLS = COLUMNS.filter((column) => !(narrow.matches && column.narrow === false) &&
    !(state.view === "GL" && column.key === "marketWarning"));
  const nxtPre = currentPremarket();
  const rows = visibleStocks().map((stock) => {
    const d = derive(stock);
    const quote = displayedStockQuote(stock, nxtPre);
    if (quote?.nxt) return { stock, d: { ...d, price: quote.p, chg: quote.chg, nxt: true } };
    if (stock.kind === "GL" && stock.q) {
      const ext = stock.q.ext;
      const extChg = ext ? pct(ext.p, stock.q.p) : null;
      const session = ext ? (ext.session === "pre" ? "프리마켓" : "애프터마켓") : "정규장";
      return { stock, d: { ...d, price: ext?.p ?? d.price, chg: ext ? extChg : d.chg,
        session, at: ext?.at ?? stock.q.at, ext } };
    }
    return { stock, d };
  }).sort(compare);
  drawSectorBoard($("#seg-chips"), currentSectorGroups(), sectorCatalog, state, quantumPage);
  $("#clear-stock-filters").disabled = !state.segs.size && !state.query;
  $("#count").textContent = `${rows.length}종목`;
  if (!rows.length) {
    const otherView = state.view === "KR" ? "GL" : "KR";
    const alternative = state.view !== "ALL" && state.query.trim() && visibleStocks(otherView).length
      ? ` <button type="button" data-stock-view="${otherView}">${otherView === "KR" ? "국내" : "해외"} 종목에서 찾기</button>` : "";
    const quantumMatch = !quantumPage && state.query.trim() && !state.segs.has("quantum") &&
      visibleStocks(state.view, new Set(["quantum"])).length;
    const themeAction = quantumMatch ? ' <button type="button" data-stock-theme="quantum">양자보안에서 찾기</button>' : "";
    $("#table-wrap").innerHTML = `<p class="empty stock-empty">조건에 맞는 종목이 없음${alternative}${themeAction}</p>`;
    updateTablePan();
    return;
  }
  const activeGroups=GROUPS.filter(g=>COLS.some(c=>c.group===g.id));
  const firstOfGroup = new Set(activeGroups.map((group) => COLS.find((column) => column.group === group.id).key));
  const groupRow = activeGroups.map((group) => {
    const span = COLS.filter((column) => column.group === group.id).length;
    return `<th colspan="${span}" scope="colgroup" class="${group.id === "id" ? "name" : "g-start"}">${esc(group.label)}</th>`;
  }).join("");
  const headRow = COLS.map((column) => {
    const sorted = state.sort.key === column.key ? ` aria-sort="${state.sort.dir === "asc" ? "ascending" : "descending"}"` : "";
    const classes = [column.cls || "", firstOfGroup.has(column.key) && column.group !== "id" ? "g-start" : ""].filter(Boolean).join(" ");
    const title = column.title ? ` title="${esc(column.title)}"` : "";
    const label = column.key === "shortBalance" && shortBalance?.asOf
      ? `공매도 잔고율<small class="stock-balance-asof">${esc(shortBalance.asOf.slice(5).replace("-", "/"))} 기준</small>`
      : column.label;
    const inner = column.sort ? `<button type="button" class="sort" data-sort="${column.key}"${title}>${label}</button>` : label;
    return `<th scope="col" class="${classes}"${sorted}>${inner}</th>`;
  }).join("");
  const body = rows.map(({ stock, d }) => `<tr>${COLS.map((column) => {
    const cell = column.cell(stock, d);
    const classes = [column.cls || "", cell.cls || "", firstOfGroup.has(column.key) && column.group !== "id" ? "g-start" : ""].filter(Boolean).join(" ");
    const fill = cell.returnStrength ? ` data-return-strength="${cell.returnStrength}"` : "";
    return column.key === "name" || column.rowHeader ? `<th scope="row" class="${classes}">${cell.html}</th>` : `<td class="${classes}"${fill}>${cell.html}</td>`;
  }).join("")}</tr>`).join("");
  const wrap = $("#table-wrap");
  const scroll = { left: wrap.scrollLeft, top: wrap.scrollTop };
  const columns = COLS.map(stockTableColumn).join("");
  wrap.innerHTML = `<table class="grid${state.view === "GL" ? " foreign-stocks" : ""}${financials&&state.view==='KR'?' wide-financials':''}"><colgroup>${columns}</colgroup><thead><tr class="groups">${groupRow}</tr><tr class="cols">${headRow}</tr></thead><tbody>${body}</tbody></table>`;
  for (const cell of wrap.querySelectorAll("[data-return-strength]")) {
    cell.style.setProperty("--return-strength", `${cell.dataset.returnStrength}%`);
  }
  fitOverviewColumns();
  wrap.scrollLeft = scroll.left;
  wrap.scrollTop = scroll.top;
  updateTablePan();
}

// Overview columns share the available desktop space. The financial timeline scrolls beyond them.
const stockColumnWidths = {
  name: 124, score: 40, price: 70, chg: 66, cap: 74, tv: 74, dd: 64,
  revTtm: 64, opTtm: 64, niTtm: 64, psr: 48, per: 48, treasury: 60,
  ym: 48, rev: 62, yoy: 60, opm: 80, spark: 72, marketWarning: 100, shortBalance: 94,
};

const quantumFinancialWidths = {
  revTtm:104, opTtm:90, niTtm:90, psr:60, per:60,
  revenue:104, operatingIncome:90, parentNetIncome:90, pe:76, pb:76, roe:76,
};

function stockTableColumn(column) {
  const timeline = column.cls === "financial-year" || column.cls === "financial-spark";
  let width = stockColumnWidths[column.key] ?? 62;
  if (column.key === "name" && state.view !== "KR") width = state.view === "GL" ? 156 : (narrow.matches ? 172 : 210);
  if (column.key === "price" && state.view !== "KR") width = 84;
  if (column.group === "ret" && column.key !== "dd") width = 67;
  if (timeline) width = column.cls === "financial-spark" ? 76 : 60;
  if (quantumPage) width = quantumFinancialWidths[column.cls === "financial-year" ? column.group : column.key] ?? width;
  const detail = timeline || (quantumPage && column.group === "monitor");
  const expand = !detail && column.group !== "monitor" && !["dd", "score"].includes(column.key);
  return `<col data-width="${width}"${expand ? " data-expand" : ""}${detail ? " data-timeline" : ""}>`;
}

function fitOverviewColumns() {
  const wrap = $("#table-wrap");
  const table = wrap.querySelector(".grid");
  if (!table) return;
  const cols = [...table.querySelectorAll("col")];
  if (state.view === "GL" && narrow.matches) cols[0].dataset.width = Math.max(104, Math.min(148, wrap.clientWidth - 192));
  const overviewWidth = cols.reduce((sum, col) => sum + (col.hasAttribute("data-timeline") ? 0 : Number(col.dataset.width)), 0);
  const spare = Math.max(0, wrap.clientWidth - overviewWidth);
  const flexible = cols.filter(col => col.hasAttribute("data-expand")).length;
  let allocated = 0;
  let index = 0;
  let total = 0;
  for (const col of cols) {
    let width = Number(col.dataset.width);
    if (col.hasAttribute("data-expand")) {
      const edge = Math.round(++index * spare / flexible);
      width += edge - allocated;
      allocated = edge;
    }
    col.style.width = `${width}px`;
    total += width;
  }
  table.style.width = `${total}px`;
}

function updateTablePan() {
  const wrap=$('#table-wrap'),pan=$('#table-pan');
  pan.hidden=wrap.scrollWidth<=wrap.clientWidth+1;
  if(!pan.hidden){pan.innerHTML=`<svg width="${wrap.scrollWidth}" height="1" aria-hidden="true"></svg>`;pan.scrollLeft=wrap.scrollLeft;}
}

function renderKpis() {
  if (quantumPage) return;
  updateMarketActivity(snapshot.stocks);
  const capWeighted = kpiWeight === "cap";
  const blocks = [
    { kind: "KR", title: "국내 보안주", index: snapshot.indices.KOSDAQ },
    { kind: "GL", title: "해외 보안주", index: snapshot.indices.IXIC },
  ];
  $("#kpis").innerHTML = blocks.map(({ kind, title, index }) => {
    const rows = snapshot.stocks.filter((stock) => stock.kind === kind).map(derive);
    const capSum = rows.reduce((total, d) => total + (d.cap || 0), 0);
    const keys = [["chg", "오늘"], ["w1", "1주"], ["m1", "1개월"], ["ytd", "연초 이후"]];
    const basket = keys.map(([key]) => capWeighted ? capWeightedReturn(rows, key) : mean(rows.map((d) => d[key])));
    const iq = index?.q || {};
    const ib = index?.b || {};
    const bench = [iq.chg ?? null, pct(iq.p, ib.w1), pct(iq.p, ib.m1), pct(iq.p, ib.ytd)];
    const cells = (values, digits = 1) => values.map((value) => `<td class="${signClass(value)}">${fmtPct(value, digits)}</td>`).join("");
    const gap = basket.map((value, i) => (value == null || bench[i] == null ? null : value - bench[i]));
    return `<article class="kpi">
      <header class="market-kpi-head"><div><h3>${title}</h3><span class="market-members">${rows.length}종목</span></div>
        <div class="market-cap"><span>합산 시가총액</span><p class="cap">${fmtEok(capSum)}<small>원</small></p></div></header>
      <table aria-label="${title} 기간별 수익률과 시장 대비 차이"><thead><tr><th scope="col">수익률</th>${keys.map(([, label]) => `<th scope="col">${label}</th>`).join("")}</tr></thead>
      <tbody><tr><th scope="row">${capWeighted ? "시총가중 평균" : "동일가중 평균"}</th>${cells(basket)}</tr>
      <tr><th scope="row">${esc(index?.name || "지수")}</th>${cells(bench)}</tr>
      <tr><th scope="row">시장 대비 (%p)</th>${gap.map((value) => `<td class="${signClass(Math.abs(value ?? 1) < 0.05 ? 0 : value)}">${value == null ? "-" : Math.abs(value) < 0.05 ? "0.0" : `${value > 0 ? "+" : ""}${value.toFixed(1)}`}</td>`).join("")}</tr></tbody></table>
    </article>`;
  }).join("");
}

function renderStatus() {
  const scope = snapshot.stocks.filter((stock) => state.view === "ALL" || stock.kind === state.view);
  const now = Date.now();
  const payload = state.livePayload;
  const nxtPre = isNxtPremarket(now) ? payload?.nxtPre : null;
  const preStocks = scope.filter(stock => nxtPre?.[stock.id])
    .map(stock => ({ ...stock, q: { at: nxtPre[stock.id].at, st: "OPEN" } }));
  let activeUsSession = "";
  const scopedQuotes = scope.map(stock => {
    const ext = stock.q?.ext;
    if (!ext) return stock;
    const open = isUsExtendedOpen(ext, now);
    if (open) activeUsSession = ext.session === "pre" ? "미국 프리마켓" : "미국 애프터마켓";
    return { ...stock, q: { at: ext.at, st: open || stock.q.st === "OPEN" ? "OPEN" : "CLOSE" } };
  });
  const { label, tone, time } = preStocks.length
    ? quoteStatus(preStocks, { marketSuccessAt: payload.marketSuccessAt, asOf: payload.asOf }, now)
    : quoteStatus(scopedQuotes, payload, now);
  const badge = $("#status-badge");
  badge.textContent = preStocks.length ? (tone === "live" ? "NXT 프리마켓" : `NXT ${label}`) : activeUsSession
    ? (tone === "live" ? activeUsSession : activeUsSession + " / " + label) : label;
  badge.dataset.state = tone;
  badge.hidden = false;
  $("#status-text").textContent = `시세 ${fmtKst(time)} KST, ${state.liveSource || "네이버 금융"}`;
}

// 가장 많이 보도된 사건 하나를 종목 표 위에 한 줄로 보여 준다. 세 매체 이상이 다룬 사건이 없으면 숨긴다.
async function renderIssueBar() {
  try {
    const issues = await loadJson("data/issue-banner.json");
    const cutoff = Date.now() - 72 * 3600000;
    const top = issues.find((issue) => Date.parse(issue.last) >= cutoff);
    if (!top) return;
    const bar = $("#issue-bar");
    bar.href = `news.html?story=${encodeURIComponent(top.id)}`;
    const language = top.lang === "en" ? '<span class="headline-language">영어</span>' : "";
    bar.innerHTML = `<span class="label">주요 이슈</span><span class="title" title="${esc(top.title)}">${esc(top.tKo || top.title)}</span>${language}<span class="meta">${top.sources}개 매체 ${top.count}건</span><span class="go">관련 기사 보기</span>`;
    bar.hidden = false;
  } catch { /* 뉴스를 못 읽어도 종목 표는 그대로 둔다 */ }
}

function refreshOpenWarning(officialChanged = false) {
  const dialog = $("#market-warning-dialog");
  if (!dialog.open) return;
  const stock = sectorCatalog.byId.get(dialog.dataset.stockId);
  if (!stock) return;
  const render = officialChanged ? showMarketWarnings : updateMarketWarningPrices;
  render(dialog, marketWarnings, stock, displayedStockQuote(stock, currentPremarket()),
    snapshot.indices[stock.market]?.q, shortHeatEntry(stock.id));
}

function shortHeatEntry(id) {
  return shortHeat?.stocks?.[id] ? { ...shortHeat.stocks[id], checkedAt: shortHeat.checkedAt } : null;
}

function refreshShortHeat() {
  if (shortHeatRequest || document.hidden) return;
  const repo = meta.live?.repo;
  const path = repo ? `https://raw.githubusercontent.com/${repo}/short-heat/short-heat.json` : "data/short-heat.json";
  shortHeatRequest = fetch(`${path}?minute=${Math.floor(Date.now() / 60000)}`,
    { cache: "no-store", signal: AbortSignal.timeout(5000) })
    .then(response => response.ok ? response.json() : null).then(next => {
      if (next?.checkedAt && next?.stocks && (!shortHeat || next.checkedAt > shortHeat.checkedAt)) {
        shortHeat = next;
        renderTable();
        refreshOpenWarning();
      }
    }).catch(() => {}).finally(() => { shortHeatRequest = null; });
}

function renderAll() {
  renderKpis();
  renderTable();
  renderStatus();
  refreshOpenWarning();
}

function applyLive(live, force = false) {
  if (!live?.q) return;
  const ids = Object.keys(live.nxtPre ?? {}).filter(id => live.q[id] && live.q[id][6] !== "OPEN");
  const nxtPre = selectNxtPremarket(live.nxtPre, ids);
  const previousPre = state.livePayload?.nxtPre || {};
  const premarketChanged = Object.keys(previousPre).length !== Object.keys(nxtPre || {}).length ||
    Object.entries(nxtPre || {}).some(([id, quote]) => quote.p !== previousPre[id]?.p || quote.chg !== previousPre[id]?.chg);
  const sourceChanged = (live.source || null) !== state.liveSource;
  state.livePayload = { ...live, nxtPre };
  state.liveSource = live.source || null;
  const sameRevision = !premarketChanged && !sourceChanged && live.rev != null && live.rev === state.liveRev;
  state.liveRev = live.rev ?? null;
  for (const stock of sectorCatalog.all) {
    const row = live.q[stock.id];
    if (!row || !acceptsListingQuote(stock.listingDate, row[5])) continue;
    const [p, chg, cap, capKrw, tv, at, st, localSource] = row;
    const usListed = quoteMarket(stock) === "US";
    if (usListed && !acceptUsQuote(stock.q, { at, st, ext: live.usExt?.[stock.id] })) continue;
    if (!usListed && (!force || stock.provider) && stock.q?.at && Date.parse(at) < Date.parse(stock.q.at)) continue;
    const ext = usListed && latestUsExtended({ p, at, st }, [stock.q?.ext, live.usExt?.[stock.id]]);
    const previousPrice = stock.q?.ext?.p ?? stock.q?.p;
    const displayedPrice = ext?.p ?? p;
    if (previousPrice != null && displayedPrice !== previousPrice) flash.set(stock.id, displayedPrice > previousPrice ? "up" : "down");
    const src = live.quoteSources?.[stock.id] || localSource || stock.provider || (!live.source ? "naver" : null);
    stock.q = { p, chg, cap, capKrw, tv, at, st, src, ...(ext ? { ext } : {}) };
  }
  for (const [id, quote] of Object.entries(live.idx || {})) {
    const index = snapshot.indices[id];
    if (index && (!index.q?.at || Date.parse(quote.at) >= Date.parse(index.q.at))) index.q = quote;
  }
  // 거래 시각과 출처는 가격이 그대로여도 갱신한다.
  if (sameRevision && !flash.size) {
    renderStatus();
    refreshOpenWarning();
  } else renderAll();
  flash.clear();
}

function refreshStatus() {
  if (state.livePayload?.nxtPre && !isNxtPremarket(Date.now())) {
    state.livePayload = { ...state.livePayload, nxtPre: null };
    renderTable();
  }
  renderStatus();
  refreshOpenWarning();
}

function restoreCloudQuotes(cloud) {
  for (const stock of sectorCatalog.all) {
    if (quoteMarket(stock) === "US" && stock.q?.at) continue;
    stock.q = structuredClone(baseQuotes[stock.id]);
  }
  state.liveRev = null;
  state.livePayload = null;
  state.liveSource = null;
  if (cloud) applyLive(cloud, true);
  else renderAll();
}

function selectView(view) {
  state.view = view;
  clearUnavailableSector();
  press($("#view-switch"), "view", view);
  renderTable();
  renderStatus();
}

function clearUnavailableSector() {
  if (state.segs.size && !stocksForSectors(sectorCatalog, currentSectorGroups(), state.segs, state.view).length) {
    state.segs.clear();
  }
}

function clearStockFilters() {
  state.segs.clear();
  state.query = $("#search").value = "";
}

function saveStockSelection() {
  const { view, cur, query, segs, sort } = state;
  history.replaceState({ ...history.state, stocks: { view, cur, query, segs: [...segs], sectorKind:state.sectorKind, sectorOrder:state.sectorOrder, sort, horizon } }, "");
}

function restoreStockSelection() {
  const saved = history.state?.stocks;
  if (saved) {
    const { view, cur, query, segs, sort } = saved;
    Object.assign(state, { view, cur, query, segs: new Set(segs), sort });
    state.sectorOrder = ["1D","1W","1M"].includes(saved.sectorOrder) ? saved.sectorOrder : "";
    if (quantumPage) state.sectorKind = saved.sectorKind || (segs?.length ? "business" : "technology");
    horizon = saved.horizon;
  } else {
    // 뉴스의 관련 종목 링크는 국내외 종목에서 검색한다.
    const params = new URLSearchParams(location.search);
    const query = params.get("q");
    const sector = params.get("sector");
    if (sector) state.segs.add(sector);
    if (query) Object.assign(state, { query, view: quantumPage ? "KR" : "ALL" });
  }
  const valid = new Set(currentSectorGroups().map(g=>g.id));
  state.segs = new Set([...state.segs].filter(id=>valid.has(id)).slice(-1));
  clearUnavailableSector();
  $("#sector-order").value = state.sectorOrder;
  $("#sector-kind-label").hidden = !quantumPage;
  $("#sector-kind").value = state.sectorKind;
  $("#search").value = state.query;
  $("#financial-horizon").value = horizon;
  if (!quantumPage) press($("#view-switch"), "view", state.view);
  press($("#cur-switch"), "cur", state.cur);
}

function bind() {
  const weights = $("#kpi-weight-switch");
  weights?.addEventListener("click", (event) => {
    const weight = event.target.closest("button")?.dataset.weight;
    if (!weight || weight === kpiWeight) return;
    kpiWeight = weight;
    press(weights, "weight", weight);
    renderKpis();
  });
  window.addEventListener("pagehide", saveStockSelection);
  $('#table-pan').addEventListener('scroll',()=>{const w=$('#table-wrap'),p=$('#table-pan');if(w.scrollLeft!==p.scrollLeft)w.scrollLeft=p.scrollLeft;});
  $('#table-wrap').addEventListener('scroll',()=>{const w=$('#table-wrap'),p=$('#table-pan');if(p.scrollLeft!==w.scrollLeft)p.scrollLeft=w.scrollLeft;});
  window.addEventListener('resize',()=>{fitOverviewColumns();updateTablePan();});
  $('#financial-horizon').addEventListener('change',e=>{horizon=e.target.value;renderTable();});
  $("#view-switch")?.addEventListener("click", (event) => {
    const view = event.target.closest("button")?.dataset.view;
    if (view) selectView(view);
  });
  $("#cur-switch").addEventListener("click", (event) => {
    const cur = event.target.closest("button")?.dataset.cur;
    if (!cur) return;
    state.cur = cur;
    press($("#cur-switch"), "cur", cur);
    renderTable();
  });
  $("#search").addEventListener("input", (event) => { state.query = event.target.value; renderTable(); });
  $("#sector-order").addEventListener("change", event => {
    state.sectorOrder = event.target.value;
    drawSectorBoard($("#seg-chips"), currentSectorGroups(), sectorCatalog, state, quantumPage);
  });
  $("#sector-kind").addEventListener("change", event => {
    state.sectorKind = event.target.value;
    state.segs.clear();
    renderTable();
  });
  $("#clear-stock-filters").addEventListener("click", () => {
    clearStockFilters();
    renderTable();
  });
  $("#seg-chips").addEventListener("click", event => {
    const button = event.target.closest("tr[data-sector-row]")?.querySelector("button");
    if (!button || button.disabled) return;
    const id = button.dataset.seg;
    if (!id) clearStockFilters();
    else state.segs = state.segs.has(id) ? new Set() : new Set([id]);
    renderTable();
  });
  $("#table-wrap").addEventListener("click", (event) => {
    const balanceId = event.target.closest("[data-short-balance]")?.dataset.shortBalance;
    if (balanceId) {
      const stock = sectorCatalog.byId.get(balanceId);
      if (stock) showShortBalance(stock);
      return;
    }
    const warningId = event.target.closest("[data-market-warning]")?.dataset.marketWarning;
    if (warningId) {
      const stock = sectorCatalog.byId.get(warningId);
      if (stock) showMarketWarnings($("#market-warning-dialog"), marketWarnings, stock,
        displayedStockQuote(stock, currentPremarket()), snapshot.indices[stock.market]?.q, shortHeatEntry(stock.id));
      refreshShortHeat();
      return;
    }
    if (event.target.closest('[data-stock-theme="quantum"]')) {
      state.segs = new Set(["quantum"]);
      renderTable();
      $("#seg-chips [data-seg=quantum]").focus({preventScroll:true});
      return;
    }
    const alternative = event.target.closest("[data-stock-view]")?.dataset.stockView;
    if (alternative) {
      selectView(alternative);
      $("#view-switch [aria-pressed=true]").focus({ preventScroll: true });
      return;
    }
    const key = event.target.closest("[data-sort]")?.dataset.sort;
    if (!key) return;
    const textual = ["name", "seg"].includes(key);
    state.sort = state.sort.key === key ? { key, dir: state.sort.dir === "desc" ? "asc" : "desc" } : { key, dir: textual ? "asc" : "desc" };
    renderTable();
  });
}

async function main() {
  initTheme();
  try {
    [snapshot, meta] = await Promise.all([loadJson(snapshotFile), loadJson("data/meta.json")]);
    startStockHeadlines(meta, quantumPage);
  } catch (error) {
    $("#status-text").textContent = "데이터를 불러오지 못함";
    $("#table-wrap").innerHTML = `<p class="empty">${esc(error.message)}</p>`;
    return;
  }

  const [annual, positions, scores, treasury, warnings, balances, heat, quantumFilings, catalog, extraAnnual] = await Promise.all([
    loadJson(quantumPage ? "data/quantum-financials.json" : "data/financials.json").catch(() => null),
    loadJson("data/positions.json").catch(() => null),
    meta.stockScores ? loadJson(meta.stockScores).catch(() => null) : null,
    loadJson("data/treasury-shares.json").catch(() => null),
    loadJson("data/market-warnings.json").catch(() => null),
    loadJson("data/short-balance.json").catch(() => null),
    meta.live?.repo ? null : loadJson("data/short-heat.json").catch(() => null),
    loadJson("data/quantum-filings.json").catch(() => null),
    loadSectorCatalog(snapshot),
    quantumPage ? null : loadJson("data/quantum-financials.json").catch(() => null),
  ]);
  sectorCatalog = catalog;
  baseQuotes = Object.fromEntries(catalog.all.map(s => [s.id, structuredClone(s.q)]));
  bindScores(catalog.all, scores, renderTable, {
    editor: meta.stockScoreEditor,
    repo: meta.live?.repo,
    relayConfig: meta.live?.relayConfig,
  });
  financials = annual;
  if (annual && extraAnnual && extraAnnual.workbookBaseDate === annual.workbookBaseDate) {
    const ordinary = new Set(annual.stocks.map(s => s.id));
    financials = {...annual, stocks:[...annual.stocks,...extraAnnual.stocks.filter(s => !ordinary.has(s.id))]};
  }
  treasuryShares = treasury;
  marketWarnings = warnings;
  shortBalance = balances;
  shortHeat = heat;
  bindMarketWarnings($("#market-warning-dialog"));
  if (positions?.period && Array.isArray(positions.stocks)) {
    filingPeriod = positions.period;
    const extra = quantumFilings?.period === filingPeriod ? quantumFilings.stocks : [];
    filings = new Map([...extra, ...positions.stocks].map((stock) => [stock.id, filingSummary(stock.finance)]));
  }
  restoreStockSelection();
  bind();
  renderAll();
  if (!quantumPage) startMarketActivity(meta.domesticMarket);
  renderIssueBar();
  startQuoteFeed(meta.live, {
    onQuotes: (payload, feed) => applyLive(payload, feed === "relay" && state.liveSource !== payload.source),
    onRelayLost: restoreCloudQuotes,
    onUnavailable: refreshStatus,
  });

  sectorSingleColumn.addEventListener("change", () => drawSectorBoard($("#seg-chips"), currentSectorGroups(), sectorCatalog, state, quantumPage));
  narrow.addEventListener("change", renderTable);
  setInterval(refreshStatus, 60000);
  refreshShortHeat();
  setInterval(refreshShortHeat, 60000);
  async function refreshBalance() {
    if (document.hidden) return;
    const next = await loadJson("data/short-balance.json").catch(() => null);
    if (next?.stocks && next.asOf >= (shortBalance?.asOf || "") &&
        (next.asOf !== shortBalance?.asOf || JSON.stringify(next.stocks) !== JSON.stringify(shortBalance.stocks))) {
      shortBalance = next;
      renderTable();
      const dialog = $("#short-balance-dialog");
      const stock = sectorCatalog.byId.get(dialog.dataset.stockId);
      if (dialog.open && stock) {
        if (balanceRatio(next.stocks[stock.id]) === null) dialog.close();
        else showShortBalance(stock);
      }
    }
  }
  setInterval(refreshBalance, 5 * 60000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) { refreshShortHeat(); refreshBalance(); }
  });
  setInterval(async () => {
    const next = await loadJson("data/market-warnings.json").catch(() => null);
    if (next?.checkedAt && next.checkedAt !== marketWarnings?.checkedAt) {
      marketWarnings = next;
      renderTable();
      refreshOpenWarning(true);
    }
  }, 60000);
}

main();
