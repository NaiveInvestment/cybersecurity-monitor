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
  return firstJudgment && until >= firstJudgment ? { effective: firstJudgment, until, rules, source } : null;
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
  const prior = status.active.find(row => row.level === "warning") || status.warningPreviewCandidate;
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

export async function marketTransitionNotices(official, stocks, today, request = fetch, backup = null) {
  const start = addDays(today, -24);
  const relevant = stocks.flatMap(stock => {
    const status = officialForStock(stock, official, today, []);
    const warning = status.active.find(row => row.level === "warning");
    const preview = status.warningPreviewCandidate;
    return warning || preview ? [{ stock, warning, preview }] : [];
  });
  const results = await mapLimit(relevant, 4, async ({ stock, warning, preview }) => {
    const fromDate = warning ? warning.effective : (preview.announced < start ? preview.announced : start);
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
    if (warning) {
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
      const file = await read(/투자경고종목지정예고/, preview.announced);
      if (file) result.warningPreview = parseEscalationPreview(file.html, file.source, "warning", preview.effective);
    }
    return [stock.id, result];
  });
  return Object.fromEntries(results.flatMap((row, i) => {
    if (row.value) return [row.value];
    const { stock, warning, preview } = relevant[i];
    const restored = savedTransition(backup, stock, today, warning || preview);
    return restored ? [[stock.id, restored]] : [];
  }));
}
