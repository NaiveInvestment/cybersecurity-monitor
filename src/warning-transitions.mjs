import { officialForStock, addDays } from "./market-warnings.mjs";
import { mapLimit } from "./naver.mjs";
import { stripTags } from "./news.mjs";

const kind = "https://kind.krx.co.kr";
const search = kind + "/disclosure/searchdisclosurebycorp.do";
const viewer = kind + "/common/disclsviewer.do";
const sourcePattern = /^https:\/\/kind\.krx\.co\.kr\/external\/\d{4}\/\d{2}\/\d{2}\/\d{6}\/\d{14}\/\d{5}\.htm$/;
const pad = number => String(number).padStart(2, "0");
const clean = value => stripTags(value).replace(/\|/g, " ").replace(/\s+/g, " ");

function adjacentDay(reference, month, day, earlier) {
  const part = pad(month) + "-" + pad(day);
  const shift = earlier ? -Number(part > reference.slice(5)) : Number(part < reference.slice(5));
  const date = (Number(reference.slice(0, 4)) + shift) + "-" + part;
  return Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date ? date : null;
}

export function parseHaltPreview(html, source) {
  if (!sourcePattern.test(source)) return null;
  const text = clean(html);
  const judgment = /정지\s*예고일\s+(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/.exec(text);
  const base = /(\d{1,2})월\s*(\d{1,2})일\s*\(D\s*-\s*2\)\s*종가\s*대비\s*40\s*%\s*이상/.exec(text);
  const halt = /높은\s*경우\s*(\d{1,2})월\s*(\d{1,2})일\s*\(1\s*일간\)/.exec(text);
  if (!judgment || !base || !halt) return null;
  const date = judgment[1] + "-" + pad(judgment[2]) + "-" + pad(judgment[3]);
  const baseDate = adjacentDay(date, base[1], base[2], true);
  const possibleHaltDate = adjacentDay(date, halt[1], halt[2], false);
  return baseDate && possibleHaltDate && baseDate < date && date < possibleHaltDate
    ? { date, baseDate, possibleHaltDate, source } : null;
}

// The additional halt for an existing risk designation is a different notice
// from a trading halt on the first day of a new risk designation.
function validDangerHalt(item) {
  if (!item || !sourcePattern.test(item.source) || !item.source.endsWith("/70835.htm")) return false;
  const { baseDate, date, possibleHaltDate } = item;
  return [baseDate, date, possibleHaltDate].every(d => /^\d{4}-\d{2}-\d{2}$/.test(d) &&
    Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d) &&
    baseDate < date && date < possibleHaltDate && baseDate >= addDays(date, -14) && possibleHaltDate <= addDays(date, 14);
}

export function parseDangerHaltPreview(html, source) {
  const text = clean(html).replace(/\s+/g, "");
  if (!text.includes("현재투자위험종목으로서") || !text.includes("투자위험종목지정중인경우에한함")) return null;
  const day = /정지예고일(\d{4})년(\d{1,2})월(\d{1,2})일/.exec(text);
  const rule = /(\d{1,2})월(\d{1,2})일종가가그직전일\((\d{1,2})월(\d{1,2})일\)종가보다상승할경우(\d{1,2})월(\d{1,2})일\(1일간\)매매거래가정지됨/.exec(text);
  if (!day || !rule || +day[2] !== +rule[1] || +day[3] !== +rule[2]) return null;
  const date = day[1] + "-" + pad(day[2]) + "-" + pad(day[3]);
  const baseDate = adjacentDay(date, rule[3], rule[4], true);
  const possibleHaltDate = adjacentDay(date, rule[5], rule[6], false);
  const item = { date, baseDate, possibleHaltDate, source };
  return validDangerHalt(item) ? item : null;
}

export function parseEscalationPreview(html, source, type, effective) {
  if (!sourcePattern.test(source) || !effective) return null;
  const text = clean(html);
  const rules = [...text.matchAll(
    /(3|5|15)일\s*전날\s*\(\s*T\s*-\s*\1\s*\)의?\s*종가보다\s*(45|60|75|100)\s*%\s*이상\s*상승/g
  )].flatMap(match => {
    const days = Number(match[1]), percent = Number(match[2]);
    const multiple = days === 15 ? 3 : 5;
    const supported = days === 3 ? percent === (type === "danger" ? 45 : 100) :
      days === 5 ? percent === 60 : percent === 100;
    const rest = text.slice(match.index + match[0].length);
    const next = rest.search(/\[\d+\]|\*\s*투자(?:경고|위험)종목|해제요건/);
    const route = next >= 0 ? rest.slice(0, next) : rest.slice(0, 320);
    const indexRule = new RegExp("종합주가지수\\s*상승률의\\s*" + multiple + "\\s*배\\s*이상");
    if (!/최근\s*15일\s*종가\s*중/.test(route)) return [];
    if (supported && indexRule.test(route)) return [{ days, percent, multiple }];
    const accountRule = (days === 5 && percent === 45) || (days === 15 && percent === 75);
    return accountRule && /특정\s*계좌/.test(route) ? [{ days, percent }] : [];
  });
  const end = /\(\s*(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일\s*까지\s*\)/.exec(text);
  if (!end) return null;
  const until = end[1] + "-" + pad(end[2]) + "-" + pad(end[3]);
  const first = /최초\s*판단일은\s*(\d{1,2})월\s*(\d{1,2})일/.exec(text);
  const firstJudgment = first ? adjacentDay(effective, first[1], first[2], false) : effective;
  const joint = type === "danger" && /투자위험종목지정및매매거래가정지될수있음/.test(text.replace(/\s+/g, ""));
  return firstJudgment && until >= firstJudgment ?
    { effective: firstJudgment, until, rules, source, ...(joint ? { withHalt: true } : {}) } : null;
}

async function readKind(request, url, options) {
  const response = await request(url, {
    ...options, signal: AbortSignal.timeout(6500),
    headers: { Referer: search + "?method=searchDisclosureByCorpMain", "X-Requested-With": "XMLHttpRequest" },
  });
  if (!response.ok) throw new Error("KIND HTTP " + response.status);
  return response.text();
}

async function readDisclosure(request, id, code) {
  const page = await readKind(request, viewer + "?method=search&acptno=" + id);
  if (/<h1\b[^>]*>[\s\S]*?\(([0-9A-Z]{6})\)\s*<\/h1>/i.exec(page)?.[1] !== code) return null;
  const doc = /value=['"](\d{14})\|Y['"]\s*selected/i.exec(page)?.[1];
  if (!doc) return null;
  const path = await readKind(request, viewer + "?method=searchContents&docNo=" + doc);
  const source = /parent\.setPath\(\s*['"][^'"]*['"]\s*,\s*['"]([^'"]+)['"]/.exec(path)?.[1];
  if (!sourcePattern.test(source || "")) return null;
  return { html: await readKind(request, source), source };
}

// Only a same-day backup accepted by resolveMarketWarningNotices is eligible.
// Match the designation again because direct and fallback lists can be mixed.
function savedTransition(backup, stock, today, notice) {
  const saved = backup?.transitions?.[stock.id];
  if (!saved || backup.date !== today || !backup.official) return null;
  const status = officialForStock(stock, backup.official, today, []);
  const prior = transitionNotice(status);
  if (!prior || ["level", "effective", "announced", "released", "reason"].some(k => prior[k] !== notice[k])) return null;
  const day = value => /^\d{4}-\d{2}-\d{2}$/.test(value);
  const validPreview = (item, type) => item && sourcePattern.test(item.source) &&
    day(item.effective) && day(item.until) && item.effective <= item.until &&
    Array.isArray(item.rules) && item.rules.every(rule => {
      if (!rule) return false;
      const { days, percent, multiple } = rule;
      if (multiple == null) return (days === 5 && percent === 45) || (days === 15 && percent === 75);
      return (days === 3 && percent === (type === "danger" ? 45 : 100) && multiple === 5) ||
        (days === 5 && percent === 60 && multiple === 5) || (days === 15 && percent === 100 && multiple === 3);
    });
  if (notice.level === "attention") {
    return validPreview(saved.warningPreview, "warning") ? { warningPreview: saved.warningPreview } : null;
  }
  if (notice.level === "danger") {
    const halt = saved.dangerHaltPreview;
    if (!validDangerHalt(halt) || halt.date < notice.effective) return null;
    const { date, baseDate, possibleHaltDate, source } = halt;
    return { dangerHaltPreview: { date, baseDate, possibleHaltDate, source } };
  }
  if (typeof saved.haltChecked !== "boolean" || typeof saved.halted !== "boolean") return null;
  const result = { haltChecked: saved.haltChecked, halted: saved.halted };
  const halt = saved.haltPreview;
  if (!saved.halted && halt) {
    if (!sourcePattern.test(halt.source) || !day(halt.baseDate) || !day(halt.date) || !day(halt.possibleHaltDate) ||
        !(halt.baseDate < halt.date && halt.date < halt.possibleHaltDate)) return null;
    const { date, baseDate, possibleHaltDate, source } = halt;
    result.haltPreview = { date, baseDate, possibleHaltDate, source };
  }
  if (validPreview(saved.dangerPreview, "danger")) result.dangerPreview = saved.dangerPreview;
  return result;
}

function transitionNotice(status) {
  return status.active.find(row => row.level === "danger" || row.level === "warning") || status.warningPreviewCandidate;
}

export async function marketTransitionNotices(official, stocks, today, request = fetch, backup = null) {
  const start = addDays(today, -24);
  const relevant = stocks.flatMap(stock => {
    const status = officialForStock(stock, official, today, []);
    const notice = transitionNotice(status);
    return notice ? [{ stock, notice }] : [];
  });
  const results = await mapLimit(relevant, 4, async ({ stock, notice }) => {
    const fromDate = notice.level === "attention" ? (notice.announced < start ? notice.announced : start) : notice.effective;
    const listing = await readKind(request, search, { method: "POST", body: new URLSearchParams({
      method: "searchDisclosureByCorpSub", forward: "searchdisclosurebycorp_sub", searchCorpName: stock.name,
      searchCodeType: "char", repIsuSrtCd: "A" + stock.code, fromDate, toDate: today,
      reportNm: "", currentPageSize: "100", pageIndex: "1", orderIndex: "1",
    }) });
    if (!/<tbody[\s>]/i.test(listing)) throw new Error("Invalid KIND disclosure list");
    const links = [...listing.matchAll(/openDisclsViewer\(\s*['"](\d{14})['"]\s*,[^)]*\)[^>]*>([\s\S]*?)<\/a>/gi)]
      .map(([, id, label]) => ({ id, title: clean(label).replace(/\s+/g, "") }))
      .sort((a, b) => b.id.localeCompare(a.id));
    const read = async (pattern, date) => {
      const match = links.find(link => pattern.test(link.title) && (!date || link.id.startsWith(date.replaceAll("-", ""))));
      return match ? readDisclosure(request, match.id, stock.code) : null;
    };
    const result = {};
    if (notice.level === "danger") {
      const halt = await read(/^(?:\[정정\])?매매거래정지예고$/);
      if (halt) result.dangerHaltPreview = parseDangerHaltPreview(halt.html, halt.source);
    } else if (notice.level === "warning") {
      const halted = links.some(link => /매매거래정지/.test(link.title) && !/예고/.test(link.title));
      const halt = !halted && await read(/^(?:\[정정\])?매매거래정지예고$/);
      const danger = await read(/투자위험종목지정예고/);
      result.haltChecked = links.length < 100;
      result.halted = halted;
      if (halt) result.haltPreview = parseHaltPreview(halt.html, halt.source);
      if (danger) {
        const date = /지정\s*예고일\s+(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/.exec(clean(danger.html));
        if (date) result.dangerPreview = parseEscalationPreview(danger.html, danger.source, "danger",
          date[1] + "-" + pad(date[2]) + "-" + pad(date[3]));
      }
    } else {
      const file = await read(/투자경고종목지정예고/, notice.announced);
      if (file) result.warningPreview = parseEscalationPreview(file.html, file.source, "warning", notice.effective);
    }
    return [stock.id, result];
  });
  return Object.fromEntries(results.flatMap((row, i) => {
    if (row.value) return [row.value];
    const { stock, notice } = relevant[i];
    const restored = savedTransition(backup, stock, today, notice);
    return restored ? [[stock.id, restored]] : [];
  }));
}
