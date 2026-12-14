import assert from "node:assert/strict";
import test from "node:test";
import { escalationPrice, firstWarningHaltCheck, marketWarningBoard, priceDistance } from "../public/lib/warning-board.js";
import { kosdaqPriceBelow } from "../public/lib/market-warnings.js";
import { parseReleaseReview, releaseReviewFor } from "../src/kind-release-notices.mjs";
import { officialForStock } from "../src/market-warnings.mjs";
import { parseEscalationPreview, parseHaltPreview } from "../src/warning-transitions.mjs";

const source = "https://kind.krx.co.kr/external/2026/12/11/001152/20261211002413/70804.htm";
const designated = "2026-12-14";
const judgment = "2026-12-15";
const possibleHalt = "2026-12-16";
const notice = { level: "warning", effective: designated };
const stock = { market: "KOSDAQ" };
const official = { complete: true };
const html = `<pre>2. 지정일 2026년 12월 14일
  4. 매매거래정지요건 지정일 이후 2일동안 40%이상 상승
  5. 해제요건 그 다음 날에 해제됨
  투자경고종목 해제여부의 최초 판단일은 12월 28일</pre>`;
const releaseReview = releaseReviewFor(
  { ...notice, releaseReview: parseReleaseReview(html, notice, source) }, [], designated
);
const warning = { ...notice, releaseReview };
const twoSessionsAgo = "2026-12-11";
const session = { date: judgment, previousDate: designated, followingDate: possibleHalt, twoSessionsAgo, tradingSession: true };
const row = { official, officialClose: { date: designated, close: 5460, previousClose: 4200, previousDate: twoSessionsAgo },
  nextSession: session };

test("a new warning uses unadjusted closing prices and the actual session dates", () => {
  assert.equal(releaseReview.haltPriceRule, true);
  assert.equal(parseReleaseReview(html.replace("40%", "20%"), notice, source).haltPriceRule, undefined);
  const expected = { date: judgment, possibleHaltDate: possibleHalt, price: 5880 };
  assert.deepEqual(firstWarningHaltCheck(row, warning, stock, designated), expected);
  assert.deepEqual(firstWarningHaltCheck({ ...row, nextSession: null, intraday: session }, warning, stock, judgment), expected);
  assert.deepEqual(firstWarningHaltCheck({
    ...row, officialClose: { ...row.officialClose, close: 6150 },
  }, warning, stock, judgment), { ...expected, price: 6160 });
});

test("the reference is hidden for a past judgment or without verified notice and closing inputs", () => {
  assert.equal(firstWarningHaltCheck(row, warning, stock, possibleHalt), null);
  assert.equal(firstWarningHaltCheck(row, notice, stock, judgment), null);
  assert.equal(firstWarningHaltCheck({ ...row, official: { complete: false } }, warning, stock, judgment), null);
  assert.equal(firstWarningHaltCheck({ ...row, officialClose: { date: designated, close: 5460 } }, warning, stock, judgment), null);
  assert.equal(firstWarningHaltCheck({ ...row, officialClose: { ...row.officialClose, date: judgment } }, warning, stock, judgment), null);
  assert.equal(firstWarningHaltCheck({ ...row, officialClose: { ...row.officialClose, previousDate: "2026-12-10" } },
    warning, stock, judgment), null);
});

test("official halt notice dates match the price conditions in the row", () => {
  const url = "https://kind.krx.co.kr/external/2026/12/14/001135/20261214002950/70835.htm";
  const haltPreview = parseHaltPreview(`정지예고일 2026년 12월 15일(D)
    12월 11일(D-2)종가 대비 40% 이상 상승하고 지정전일 종가보다 높은 경우 12월 16일(1일간)`, url);
  assert.deepEqual(haltPreview, { date: judgment, baseDate: "2026-12-11", possibleHaltDate: possibleHalt, source: url });
  const withPreview = { ...row, official: { ...official, transitions: { haltPreview } },
    officialClose: { ...row.officialClose, previousDate: "2026-12-11" } };
  assert.equal(firstWarningHaltCheck(withPreview, warning, stock, designated)?.source, url);
  assert.deepEqual(firstWarningHaltCheck({ ...withPreview, officialClose: { ...row.officialClose, previousDate: "2026-12-10" } },
    warning, stock, judgment), { date: judgment, possibleHaltDate: possibleHalt, source: url });
  const settled = { ...withPreview, officialClose: { date: judgment, close: 5880, previousClose: 5460 },
    official: { ...official, transitions: { designationClose: 4200, haltPreview: { ...haltPreview, settledBase: 4200 } } } };
  assert.equal(firstWarningHaltCheck(settled, warning, stock, judgment).closeMet, true);
  assert.equal(firstWarningHaltCheck(settled, { ...warning, released: possibleHalt }, stock, judgment), null);
  withPreview.official.transitions.halted = true;
  assert.equal(firstWarningHaltCheck(withPreview, warning, stock, judgment), null);
});

test("warning designation uses the routes in the notice and the verified highest close", () => {
  const url = "https://kind.krx.co.kr/external/2026/12/14/001143/20261214002958/70805.htm";
  const warningPreview = parseEscalationPreview(`
    [1] 판단일(T)의 종가가 5일 전날(T-5)의 종가보다 60% 이상 상승
    당일을 포함한 최근 15일 종가중 가장 높은 가격
    같은 기간 종합주가지수 상승률의 5배 이상
    [2] 판단일(T)의 종가가 15일 전날(T-15)의 종가보다 100% 이상 상승
    당일을 포함한 최근 15일 종가중 가장 높은 가격
    같은 기간 종합주가지수 상승률의 3배 이상
    * 투자경고종목 지정여부의 최초 판단일은 12월 15일이며 (2026년 12월 29일까지)`, url, "warning", judgment);
  assert.deepEqual(warningPreview.rules, [{ days: 5, percent: 60, multiple: 5 }, { days: 15, percent: 100, multiple: 3 }]);
  const report = { official: { ...official, transitions: { warningPreview } },
    officialClose: { date: designated, close: 18780 },
    nextSession: { ...session, checks: [
      { days: 5, multiple: 5, baseDate: "2026-12-08" }, { days: 15, multiple: 3, baseDate: "2026-11-24" },
    ] } };
  const heat = { closed: { date: designated, close: 18780, nextHigh14: 18780,
    nextAlertBases: { 5: { date: "2026-12-08", close: 12800 }, 15: { date: "2026-11-24", close: 8210 } } } };
  assert.deepEqual(escalationPrice(report, stock, "warning", heat, designated), {
    date: judgment, price: 18780, days: 15, percent: 100, multiple: 3, source: url,
  });
  assert.deepEqual(escalationPrice(report, stock, "warning", { closed: { ...heat.closed, close: 18850 } }, designated),
    { date: judgment, source: url });
  const missingSession = { ...report, nextSession: null };
  assert.deepEqual(escalationPrice(missingSession, stock, "warning", heat, designated), { date: judgment, source: url });
  assert.deepEqual(escalationPrice(missingSession, stock, "warning", heat, possibleHalt), { source: url });
  assert.equal(escalationPrice(missingSession, stock, "warning", heat, "2026-12-30"), null);
  const riskReport = { ...report, official, nextSession: { ...report.nextSession, warningDay: 2 } };
  assert.deepEqual(escalationPrice(riskReport, stock, "danger", heat, designated), { awaitingWindow: true });
  riskReport.nextSession.checks.push({ days: 3, multiple: 5, baseDate: "2026-12-10" });
  heat.closed.nextAlertBases[3] = { date: "2026-12-10", close: 16000 };
  riskReport.nextSession.warningDay = 3;
  const reference = escalationPrice(riskReport, stock, "danger", heat, designated);
  assert.equal(reference.price, 23200);
  assert.equal(reference.days, 3);
  assert.equal(reference.source, null);
  riskReport.nextSession.warningDay = 15;
  assert.equal(escalationPrice(riskReport, stock, "danger", heat, designated).price, 18780);
});

test("a warning preview can outlast the one-day attention designation", () => {
  const company = { code: "488280", name: "에스투더블유" };
  const preview = { ...company, level: "attention", reason: "투자경고 지정예고",
    announced: designated, effective: judgment, released: null };
  const results = { attention: { rows: [preview] }, warning: { rows: [] }, danger: { rows: [] } };
  const status = officialForStock(company, results, possibleHalt, []);
  assert.deepEqual(status.active, []);
  assert.equal(status.warningPreviewCandidate, preview);
  results.warning.rows.push({ ...company, level: "warning", announced: judgment, effective: possibleHalt });
  assert.equal(officialForStock(company, results, possibleHalt, []).warningPreviewCandidate, undefined);
});

test("official judgement begins on the published date and can include an account-related rule", () => {
  const url = "https://kind.krx.co.kr/external/2026/06/16/000669/20260616001505/70805.htm";
  const preview = parseEscalationPreview(`
    [1] 판단일(T)의 종가가 5일 전날(T-5)의 종가보다 45% 이상 상승
    당일을 포함한 최근 15일 종가중 가장 높은 가격
    특정계좌(군)이 일정 비율을 매수
    * 투자경고종목 지정여부의 최초 판단일은 12월 16일이며 (2026년 12월 29일까지)
  `, url, "warning", judgment);
  assert.deepEqual(preview, { effective: possibleHalt, until: "2026-12-29", rules: [{ days: 5, percent: 45 }], source: url });
});

test("release requires all three barriers to be missed and rolls using the next judgment's dates", () => {
  const sessions = ["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01",
    "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10",
    "2026-12-11", designated, judgment, possibleHalt, "2026-12-17"];
  const prices = [13040, 15030, 15680, 18870, 21350, 21550, 19570, 20700, 20900, 24950, 24950, 24950, 25650, 24500, 28650];
  const history = prices.map((close, index) => ({ date: sessions[index], close }));
  const designation = { level: "warning", effective: "2026-12-02" };
  const original = "https://kind.krx.co.kr/external/2026/12/01/000778/20261201001865/70804.htm";
  const rules = `2. 지정일 2026년 12월 02일
  5. 해제요건 다음 사항에 모두 해당하지 않을 경우 그 다음 날에 해제됨
  ① 판단일(T)의 종가가 5일 전날(T-5)의 종가보다 60% 이상 상승
  ② 판단일(T)의 종가가 15일 전날(T-15)의 종가보다 100% 이상 상승
  ③ 판단일(T)의 종가가 최근 15일 종가중 최고가
  투자경고종목 해제여부의 최초 판단일은 12월 15일이며, 5일 전날 및 15일 전날은 각각 12월 08일 및 11월 24일`;
  designation.releaseReview = parseReleaseReview(rules, designation, original);
  const review = releaseReviewFor(designation, sessions, judgment, history, designated);
  assert.deepEqual(review.nextDecision, { date: judgment, followingDate: possibleHalt, below: 26080 });
  assert.equal(kosdaqPriceBelow(review.nextDecision.below), 26050);
  assert.equal(kosdaqPriceBelow(20000), 19990);
  assert.equal(kosdaqPriceBelow(26050), 26000);
  assert.equal(priceDistance(26050, 28650).toFixed(1), "-9.1");
  assert.equal(priceDistance(34300, 28650).toFixed(1), "19.7");
  assert.equal(priceDistance(37200, 28650).toFixed(1), "29.8");
  assert.equal(priceDistance(37200, null), null);
  assert.equal(releaseReviewFor(designation, sessions, judgment, history.slice(1), designated).nextDecision.below, undefined);

  const completed = [...history, { date: judgment, close: 28000 }];
  const rolled = releaseReviewFor(designation, sessions, possibleHalt, completed, judgment);
  assert.deepEqual(rolled.nextDecision, { date: possibleHalt, followingDate: "2026-12-17", below: 28650 });
  const met = [...history, { date: judgment, close: 26050 }];
  assert.deepEqual(releaseReviewFor(designation, sessions, possibleHalt, met, judgment).nextDecision,
    { date: judgment, followingDate: possibleHalt, below: 26080, closeMet: true });
  assert.equal(releaseReviewFor({ ...designation, released: possibleHalt }, sessions, judgment,
    history, designated).nextDecision, undefined);
});

test("price distances use a fresh trading price and fall back to the official close", () => {
  const now = Date.parse("2026-12-15T01:00:00Z");
  const security = { ...stock, kind: "KR", id: "042510", name: "라온시큐어" };
  const report = { officialDate: judgment, checkedAt: new Date(now).toISOString(), stocks: { "042510": {
    official: { complete: true, active: [{ ...warning, releaseReview: { source,
      nextDecision: { date: judgment, followingDate: possibleHalt, below: 26080 } } }] },
    officialClose: { date: designated, close: 28650 },
  } } };
  const quote = { p: 27000, st: "OPEN", at: new Date(now).toISOString() };
  const getEntry = q => marketWarningBoard([{ ...security, q }], report, {}, {}, now).active[0];
  assert.deepEqual(getEntry(quote).comparison, { price: 27000, live: true });
  assert.equal(getEntry(quote).releaseCheck.price, 26050);
  assert.deepEqual(getEntry({ ...quote, at: new Date(now - 181000).toISOString() }).comparison,
    { price: 28650, date: designated });
  report.stocks["042510"].official.complete = false;
  assert.equal(getEntry(quote).releaseCheck, null);
});
