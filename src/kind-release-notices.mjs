import { officialForStock } from "./market-warnings.mjs";
import { mapLimit } from "./naver.mjs";
import { stripTags } from "./news.mjs";

const kind = "https://kind.krx.co.kr";
const search = kind + "/disclosure/searchdisclosurebycorp.do";
const viewer = kind + "/common/disclsviewer.do";
const title = { warning: "투자경고", danger: "투자위험" };
const sourcePattern = /^https:\/\/kind\.krx\.co\.kr\/external\/\d{4}\/\d{2}\/\d{2}\/\d{6}\/\d{14}\/\d{5}\.htm$/;
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const pad = number => String(number).padStart(2, "0");

export function parseReleaseReview(html, notice, source) {
  const text = stripTags(html).replace(/\|/g, " ").replace(/\s+/g, " ");
  const designated = /(?:^|\s)지정일\s+(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/.exec(text);
  if (!designated || `${designated[1]}-${pad(designated[2])}-${pad(designated[3])}` !== notice.effective) return null;
  const review = new RegExp(`${title[notice.level]}종목\\s*해제\\s*여부의\\s*최초\\s*판단일은\\s*(?:(\\d{4})년\\s*)?(\\d{1,2})월\\s*(\\d{1,2})일`).exec(text);
  if (!review || !sourcePattern.test(source)) return null;
  const [year, month, day] = [review[1] || notice.effective.slice(0, 4), pad(review[2]), pad(review[3])];
  const sameYear = `${year}-${month}-${day}`;
  const date = !review[1] && sameYear < notice.effective ? `${Number(year) + 1}-${month}-${day}` : sameYear;
  const parsed = Date.parse(date);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date ||
      parsed - Date.parse(notice.effective) < 0 || parsed - Date.parse(notice.effective) > 90 * 86400000) return null;
  const criteria = text.slice(text.lastIndexOf("해제요건", review.index), review.index);
  const result = { date, source, nextSession: /그\s*다음\s*(?:매매거래일|거래일|날)에\s*(?:지정\s*)?해제/.test(criteria) };
  if (notice.level === "warning") {
    const haltSection = /매매거래\s*정지\s*요건(.*?)해제\s*요건/.exec(text)?.[1] || "";
    if (/2\s*일\s*(?:동안|간)\s*40\s*%\s*이상\s*상승/.test(haltSection)) result.haltPriceRule = true;
  }
  const footnote = text.slice(review.index + review[0].length, review.index + review[0].length + 160);
  const base = /5일\s*전날\s*(?:및|과|와)\s*15일\s*전날은\s*각각\s*(\d{1,2})월\s*(\d{1,2})일\s*(?:및|과|와)\s*(\d{1,2})월\s*(\d{1,2})일/.exec(footnote);
  const condition = /15일\s*전날\s*\(\s*T\s*-\s*15\s*\)의\s*종가보다\s*(75|100)\s*%\s*이상\s*상승/.exec(criteria);
  const condition5 = /(?:^|\D)5일\s*전날\s*\(\s*T\s*-\s*5\s*\)의\s*종가보다\s*(45|60)\s*%\s*이상\s*상승/.exec(criteria);
  const asBaseDate = (month, day) => {
    const baseMonthDay = pad(month) + "-" + pad(day);
    const baseYear = Number(date.slice(0, 4)) - Number(baseMonthDay > date.slice(5));
    const baseDate = baseYear + "-" + baseMonthDay;
    const baseTime = Date.parse(baseDate);
    if (Number.isFinite(baseTime) && new Date(baseTime).toISOString().slice(0, 10) === baseDate &&
        parsed - baseTime > 0 && parsed - baseTime <= 45 * 86400000) {
      return baseDate;
    }
    return null;
  };
  if (base && condition) {
    const date15 = asBaseDate(base[3], base[4]);
    const date5 = asBaseDate(base[1], base[2]);
    if (date15) {
      result.thresholdBaseDate = date15;
      result.thresholdRate = Number(condition[1]);
    }
    if (date15 && date5 > date15 && condition5 &&
        /모두\s*해당하지\s*(?:않을|아니할)/.test(criteria) && /최근\s*15일\s*종가\s*중\s*최고가/.test(criteria)) {
      result.releaseRules = { date5, date15, rate5: Number(condition5[1]), rate15: Number(condition[1]) };
    }
  }
  return result;
}

async function kindText(request, url, options = {}) {
  const response = await request(url, { ...options, signal: AbortSignal.timeout(6500),
    headers: { Referer: search + "?method=searchDisclosureByCorpMain", "X-Requested-With": "XMLHttpRequest" } });
  if (!response.ok) throw new Error(`KIND HTTP ${response.status}`);
  return response.text();
}

async function findReleaseReview(request, stock, notice, today) {
  const html = await kindText(request, search, { method: "POST", body: new URLSearchParams({
    method: "searchDisclosureByCorpSub", forward: "searchdisclosurebycorp_sub",
    searchCorpName: notice.name, searchCodeType: "char", repIsuSrtCd: `A${stock.code}`,
    fromDate: notice.announced, toDate: today, reportNm: `${title[notice.level]}종목`,
    currentPageSize: "100", pageIndex: "1", orderIndex: "1",
  }) });
  const expected = new RegExp(`^(?:\\[정정\\])?${title[notice.level]}종목(?:재)?지정$`);
  for (const [, id, label] of html.matchAll(/openDisclsViewer\(\s*['"](\d{14})['"]\s*,[^)]*\)[^>]*>([\s\S]*?)<\/a>/gi)) {
    const name = stripTags(label).replace(/\s+/g, "");
    if (!expected.test(name)) continue;
    const corrected = name.startsWith("[정정]");
    const page = await kindText(request, `${viewer}?acptno=${id}&docno=&method=search&viewerhost=`);
    const identity = /<h1\b[^>]*>[\s\S]*?\(([0-9A-Z]{6})\)\s*<\/h1>/i.exec(page);
    if (identity?.[1] !== stock.code) continue;
    const doc = /value=['"](\d{14})\|Y['"]\s*selected/i.exec(page)?.[1];
    if (!doc) {
      if (corrected) return null;
      continue;
    }
    const path = await kindText(request, `${viewer}?method=searchContents&docNo=${doc}`);
    const source = /parent\.setPath\(\s*['"][^'"]*['"]\s*,\s*['"]([^'"]+)['"]/.exec(path)?.[1];
    if (!sourcePattern.test(source || "")) {
      if (corrected) return null;
      continue;
    }
    const detail = parseReleaseReview(await kindText(request, source), notice, source);
    if (detail || corrected) return detail;
  }
  return null;
}

export async function addReleaseReviews(official, stocks, today, request = fetch) {
  const eligible = new Map();
  for (const stock of stocks) {
    const { active, upcoming } = officialForStock(stock, official, today, []);
    for (const row of [...active, ...upcoming]) {
      if (!(row.level in title) || row.released || !isoDay.test(row.announced)) continue;
      if (row.releaseReview?.releaseRules) continue;
      eligible.set(row, stock);
    }
  }
  await mapLimit([...eligible], 3, async ([row, stock]) => {
    const review = await findReleaseReview(request, stock, row, today);
    if (review) row.releaseReview = review;
  });
  return [...eligible.keys()].filter(row => row.releaseReview).length;
}

export function releaseReviewFor(row, sessions, today, history = [], cutoff = null) {
  const review = row.releaseReview;
  if (!review || !isoDay.test(review.date) || !sourcePattern.test(review.source)) return null;
  const firstPossible = review.nextSession === true && review.date >= today && sessions.includes(review.date)
    ? sessions.find(day => day > review.date) ?? null : null;
  const context = { date: review.date, source: review.source, firstPossible };
  if (review.haltPriceRule === true) context.haltPriceRule = true;
  const baseDate = review.thresholdBaseDate;
  const baseClose = firstPossible && cutoff && isoDay.test(baseDate || "") && baseDate <= cutoff && baseDate < review.date
    ? history.find(point => point.date === baseDate)?.close : null;
  const rate = review.thresholdRate;
  if (Number.isFinite(baseClose) && baseClose > 0 && [75, 100].includes(rate)) {
    context.threshold15 = { baseDate, baseClose, rate, price: baseClose * (100 + rate) / 100 };
  }
  if (row.released || !review.nextSession || !review.releaseRules || !cutoff) return context;
  const { date5, date15, rate5, rate15 } = review.releaseRules;
  const prices = new Map(history.map(point => [point.date, point.close]));
  function decisionFor(judgment) {
    const date = sessions[judgment];
    const followingDate = sessions[judgment + 1];
    if (!date || !followingDate) return null;
    const decision = { date, followingDate };
    const start = sessions[judgment - 15];
    const fifth = sessions[judgment - 5];
    if (!start || sessions[judgment - 1] > cutoff || (date === review.date && (start !== date15 || fifth !== date5))) {
      return decision;
    }
    const sample = sessions.slice(judgment - 15, judgment).map(day => prices.get(day));
    if (!sample.every(price => Number.isFinite(price) && price > 0)) return decision;
    const barriers = [prices.get(fifth) * (100 + rate5) / 100, prices.get(start) * (100 + rate15) / 100,
      Math.max(...sample.slice(1))];
    return { ...decision, below: Math.min(...barriers) };
  }
  const last = cutoff >= review.date ? decisionFor(sessions.indexOf(cutoff)) : null;
  const judgedClose = prices.get(cutoff);
  if (last?.followingDate >= today && judgedClose > 0 && judgedClose < last.below) {
    return { ...context, nextDecision: { ...last, closeMet: true } };
  }
  const next = decisionFor(sessions.findIndex(day => day >= review.date && day >= today && day > cutoff));
  if (next) context.nextDecision = next;
  return context;
}
