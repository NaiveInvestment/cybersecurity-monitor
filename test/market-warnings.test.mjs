import assert from "node:assert/strict";
import test from "node:test";
import { addDays, intradayPriceBases, KIND_WARNINGS, lastClosedDate, officialForStock, parseKindWarningPage, priceChecks } from "../src/market-warnings.mjs";
import { noticeUrl, noticeWindow, resolveMarketWarningNotices, warningLevels } from "../src/market-warning-notices.mjs";
import { addReleaseReviews, parseReleaseReview, releaseReviewFor } from "../src/kind-release-notices.mjs";
import { kosdaqPriceLevel, compactMarketWarning, marketWarningBadge, nextWarningPrice, shortHeatView, warningActions, warningPriceView, warningSchedule } from "../public/lib/market-warnings.js";
import { parseRegularBars, shortHeatMetrics } from "../src/short-heat.mjs";

const today = "2026-11-27";
const now = Date.parse(today + "T14:00:00+09:00");
const dates = Array.from({ length: 16 }, (_, i) => addDays(today, i - 15));
const check = (data, id) => data.checks.find(item => item.id === id);
const stock = { code: "053800", name: "안랩" };
const row = (level, effective, released = null, name = stock.name, reason = null) => ({
  code: "05380", name, level, effective, announced: addDays(effective, -1), released, reason,
});

test("KIND HTTP 403 falls back only to verified, fresh notice lists for the same Korean date", async () => {
  const backup = {
    date: today, checkedAt: new Date(now - 600000).toISOString(), source: KIND_WARNINGS, window: noticeWindow(today),
    official: { attention: { rows: [] }, warning: { rows: [row("warning", today)] }, danger: { rows: [] } },
  };
  const request = (data, direct = []) => async (url, options) => {
    if (url === noticeUrl) return data ? Response.json(data) : new Response(null, { status: 503 });
    const level = warningLevels[Number(options.body.get("menuIndex")) - 1];
    return direct.includes(level)
      ? new Response("<tbody><tr><td>빈 목록</td></tr></tbody>전체 <em>0</em>건 : <strong>1</strong>/1")
      : new Response(null, { status: 403 });
  };
  const resolve = (data, direct) => resolveMarketWarningNotices(today, now, request(data, direct));
  const restored = await resolve(backup);
  assert.deepEqual(restored.fallbackLevels, warningLevels);
  assert.deepEqual(restored.errors, {});
  assert.equal(restored.officialCheckedAt, backup.checkedAt);
  const designation = officialForStock(stock, restored.official, today, dates);
  assert.equal(designation.complete, true);
  assert.equal(designation.active[0].level, "warning");
  const partial = await resolve(backup, ["warning"]);
  assert.deepEqual(partial.fallbackLevels, ["attention", "danger"]);
  assert.deepEqual(partial.official.warning.rows, []);
  for (const invalid of [null, { ...backup, date: addDays(today, -1) },
    { ...backup, checkedAt: new Date(now - 5 * 3600000).toISOString() },
    { ...backup, window: { ...backup.window, longFrom: today } },
    { ...backup, official: { ...backup.official, warning: null } }]) {
    const result = await resolve(invalid);
    assert.deepEqual(result.fallbackLevels, []);
    assert.deepEqual(result.errors, { attention: "HTTP 403", warning: "HTTP 403", danger: "HTTP 403" });
    assert.equal(officialForStock(stock, result.official, today, dates).complete, false);
  }
  let requestedBackup = false;
  const direct = await resolveMarketWarningNotices(today, now, async (url, options) => {
    requestedBackup ||= url === noticeUrl;
    return request(backup, warningLevels)(url, options);
  });
  assert.equal(requestedBackup, false);
  assert.deepEqual(direct.errors, {});
  const checkedOut = await resolveMarketWarningNotices(today, now, async (url, options) => {
    requestedBackup ||= url === noticeUrl;
    return request(null)(url, options);
  }, backup);
  assert.equal(requestedBackup, false);
  assert.deepEqual(checkedOut.fallbackLevels, warningLevels);
});

test("reads KIND exact row count and distinguishes an empty list from a broken response", () => {
  const table = (rows, count, page = 1) => `<tbody>${rows}</tbody>전체 <em>${count}</em>건 : <strong>${page}</strong>/1`;
  const markup = `<tr><td>1</td><td><a onclick="companysummary_open('05380')">안랩</a></td>
    <td>투자경고 지정예고</td><td>2026-11-26</td><td>2026-11-27</td></tr>`;
  assert.deepEqual(parseKindWarningPage(table(markup, 1), "attention", 1).rows,
    [row("attention", today, null, stock.name, "투자경고 지정예고")]);
  assert.equal(parseKindWarningPage(table("<tr><td>조회된 결과값이 없습니다.</td></tr>", 0), "danger", 1).rows.length, 0);
  assert.throws(() => parseKindWarningPage(table(markup, 2), "attention", 1), /건수/);
  assert.throws(() => parseKindWarningPage("<html>차단</html>", "warning", 1), /형식/);
});

test("official designations are effective-dated and exclude preferred shares and released warnings", () => {
  const caution = row("attention", today, null, stock.name, "투자경고 지정예고");
  const future = row("warning", "2026-11-30");
  const official = officialForStock(stock, {
    attention: { rows: [caution, row("attention", today, null, "안랩우")] },
    warning: { rows: [future, row("warning", "2026-11-20", today)] }, danger: { rows: [] },
  }, today, dates);
  assert.deepEqual(official.active, [caution]);
  assert.deepEqual(official.upcoming, [future]);
  assert.equal(official.recentRelease.released, today);
  assert.deepEqual(official.attentionHistory, [caution]);
  assert.equal(official.complete, true);
  assert.equal(officialForStock(stock, { attention: { rows: [] } }, today, []).attentionHistory, null);
  const partial = officialForStock(stock, { attention: { rows: [] }, warning: { rows: [] } }, today, dates);
  assert.equal(partial.complete, false);
  const feed = { officialDate: today, checkedAt: new Date(now).toISOString(), stocks: { [stock.code]: { official } } };
  assert.equal(marketWarningBadge(feed, stock.code, now).label, "투자주의 지정 중");
  assert.equal(marketWarningBadge(feed, stock.code, now).detail, "투자경고 지정 예정");
  assert.equal(marketWarningBadge(feed, stock.code, now + 24 * 3600000).label, "공시 미확인");
  assert.equal(marketWarningBadge({ ...feed, officialCheckedAt: new Date(now - 13 * 3600000).toISOString() },
    stock.code, now).label, "공시 미확인");
});

test("KIND release review uses the matching designation date and next trading session", () => {
  const source = "https://kind.krx.co.kr/external/2026/12/04/000795/20261204001907/70804.htm";
  const target = row("warning", "2026-12-07");
  const html = "<p>2. 지정일 | 2026년 12월 07일</p><p>5. 해제요건 | 그 다음 날에 해제됨</p>" +
    "<p>*투자경고종목 해제여부의 최초 판단일은 12월 18일(예정)이며</p>";
  const review = parseReleaseReview(html, target, source);
  assert.deepEqual(review, { date: "2026-12-18", source, nextSession: true });
  assert.equal(parseReleaseReview(html, { ...target, effective: "2026-12-08" }, source), null);
  assert.equal(parseReleaseReview(html.replace("18일", "32일"), target, source), null);
  assert.equal(parseReleaseReview(html, target, "https://example.com/warning"), null);
  assert.equal(parseReleaseReview(html.replace("12월 07일", "12월 29일").replace("12월 18일", "01월 12일")
    .replaceAll("투자경고", "투자위험"), row("danger", "2026-12-29"), source).date, "2027-01-12");
  const withReview = { ...target, releaseReview: review };
  assert.deepEqual(releaseReviewFor(withReview, ["2026-12-18", "2026-12-21"], "2026-12-07"),
    { date: "2026-12-18", source, firstPossible: "2026-12-21" });
  assert.equal(releaseReviewFor(withReview, ["2026-12-18", "2026-12-21"], "2026-12-19").firstPossible, null);
  assert.equal(releaseReviewFor(withReview, ["2026-12-21"], "2026-12-07").firstPossible, null);
});

test("the 15-session threshold uses only a closed price on the reference date published by KIND", () => {
  const source = "https://kind.krx.co.kr/external/2026/12/04/000795/20261204001907/70804.htm";
  const target = row("warning", "2026-12-07");
  const html = "<p>2. 지정일 2026년 12월 07일</p><p>5. 해제요건 그 다음 날에 해제됨</p>" +
    "<p>판단일(T)의 종가가 15일 전날(T-15)의 종가보다 100% 이상 상승</p>" +
    "<p>투자경고종목 해제여부의 최초 판단일은 12월 18일(예정)이며, " +
    "5일 전날 및 15일 전날은 각각 12월 11일 및 11월 27일(예정)이며</p>";
  const releaseReview = parseReleaseReview(html, target, source);
  assert.equal(releaseReview.thresholdBaseDate, "2026-11-27");
  assert.equal(parseReleaseReview(html.replace("100%", "90%"), target, source).thresholdBaseDate, undefined);
  assert.equal(parseReleaseReview(html.replace("11월 27일", "11월 32일"), target, source).thresholdBaseDate, undefined);
  const sessions = ["2026-12-18", "2026-12-21"];
  const quotes = [{ date: "2026-11-26", close: 6000 }, { date: "2026-11-27", close: 2247.5 }];
  const checked = { ...target, releaseReview };
  assert.deepEqual(releaseReviewFor(checked, sessions, "2026-12-07", quotes, "2026-12-07").threshold15,
    { baseDate: "2026-11-27", baseClose: 2247.5, rate: 100, price: 4495 });
  const rate75 = { ...target, releaseReview: parseReleaseReview(html.replace("100%", "75%"), target, source) };
  assert.equal(releaseReviewFor(rate75, sessions, "2026-12-07", quotes, "2026-12-07").threshold15.price, 3933.125);
  assert.equal(releaseReviewFor(checked, sessions, "2026-12-07", quotes, "2026-11-26").threshold15, undefined);
  assert.equal(releaseReviewFor(checked, sessions, "2026-12-19", quotes, "2026-12-19").threshold15, undefined);
});

test("the schedule prioritizes confirmed releases and labels estimates and one-session cautions", () => {
  const active = row("warning", "2026-12-07");
  const review = { date: "2026-12-18", firstPossible: "2026-12-21",
    source: "https://kind.krx.co.kr/external/2026/12/04/000795/20261204001907/70804.htm" };
  const scheduled = { ...active, releaseReview: review };
  assert.deepEqual(warningSchedule(scheduled, null, "2026-12-07").fields.map(f => [f.label, f.date]), [
    ["지정일", "2026-12-07"], ["최초 해제 판단일", "2026-12-18"], ["해제 가능일", "2026-12-21"],
  ]);
  assert.deepEqual(warningSchedule({ ...scheduled, released: "2026-12-22" }, null, "2026-12-07").fields.at(-1),
    { label: "확정 해제일", date: "2026-12-22", text: null });
  assert.equal(warningSchedule(scheduled, null, "2026-12-19").fields.at(-1).text, "공시 대기");
  assert.equal(warningSchedule(active, null, "2026-12-07").fields.at(-1).text, "공시 대기");
  assert.equal(warningSchedule(row("attention", today), null, today).fields[0].text, "1거래일");
  assert.deepEqual(warningSchedule(row("attention", today), { ...active, released: today }, today).fields.at(-1),
    { label: "확정 해제일", date: today, text: "투자경고" });
  assert.equal(warningSchedule(null, { ...active, released: "2026-12-22" }, "2026-12-22").fields[0].label, "최근 해제일");
});

test("an unresolved KIND correction suppresses an older original date", async () => {
  const original = "20261126000001";
  const correction = "20261127000002";
  const listing = `<a onclick="openDisclsViewer('${correction}','')">[정정] 투자경고종목 지정</a>
    <a onclick="openDisclsViewer('${original}','')">투자경고종목 지정</a>`;
  const notice = row("warning", today);
  const official = { warning: { rows: [notice] } };
  const visited = [];
  const request = async url => {
    visited.push(url);
    if (url.includes("searchdisclosurebycorp")) return new Response(listing);
    if (url.includes(`acptno=${correction}`)) {
      return new Response(`<h1>안랩 (053800)</h1><option value='${correction}|Y' selected>정정</option>`);
    }
    if (url.includes(`docNo=${correction}`)) {
      return new Response(`parent.setPath('', 'https://kind.krx.co.kr/external/2026/11/27/000002/${correction}/70804.htm')`);
    }
    return new Response("2. 지정일 2026년 11월 27일. 해제 세부 요건 정정");
  };
  assert.equal(await addReleaseReviews(official, [stock], today, request), 0);
  assert.equal(visited.some(url => url.includes(original)), false);
});

test("close selection, windows, equality and 15-day index multiplier", () => {
  assert.equal(lastClosedDate(now, { st: "CLOSE", at: new Date(now).toISOString() }), "2026-11-26");
  const evening = Date.parse(today + "T16:00:00+09:00");
  assert.equal(lastClosedDate(evening, { st: "OPEN", at: new Date(evening).toISOString() }), "2026-11-26");
  assert.equal(lastClosedDate(evening, { st: "CLOSE", at: new Date(evening).toISOString() }), today);
  const prices = dates.map((date, i) => ({ date, close: i === 15 ? 160 : i === 0 ? 80 : 100 }));
  const benchmark = dates.map((date, i) => ({ date, close: i === 15 ? 125 : 100 }));
  const checks = priceChecks(prices, benchmark, today);
  assert.equal(check(checks, "short").result, 60);
  assert.equal(check(checks, "short").pricePass, true);
  assert.equal(check(checks, "short").indexPass, false);
  assert.equal(check(checks, "medium").pricePass, true);
  assert.equal(check(checks, "medium").indexPass, true);
  assert.equal(checks.high15, 160);
  const missing = priceChecks(prices.filter(item => item.date !== dates[14]), benchmark, today);
  assert.equal(check(missing, "short").result, null);
  assert.equal(missing.high15, null);
});

test("annual excess subtracts the same-date market return", () => {
  const current = { date: "2024-02-29", close: 300 };
  const earlier = { date: "2023-02-28", close: 100 };
  const next = { date: "2023-03-01", close: 300 };
  const benchmark = [earlier, next, { ...current, close: 90 }];
  const result = priceChecks([earlier, next, current], benchmark, current.date).annual;
  assert.equal(result.baseDate, earlier.date);
  assert.equal(result.excess, 210);
  assert.equal(result.cutoffPrice, 290);
});

test("intraday bases use T-3/T-5/T-15 and exactly 40 completed sessions", () => {
  const history = Array.from({ length: 42 }, (_, i) => ({ date: addDays(today, i - 41), close: i === 41 ? 9999 : 100 + i }));
  const benchmark = history.map(row => ({ ...row, close: 100 }));
  const intraday = intradayPriceBases(history, benchmark, today, addDays(today, -1));
  assert.equal(intraday.previousClose, 140);
  assert.deepEqual(intraday.checks.slice(0, 3).map(({ prior }) => prior), [138, 136, 126]);
  assert.deepEqual(intraday.overheat, { average: 120.5, cutoffPrice: 157 });
  assert.equal(intraday.high14, 140);
  const missing = intradayPriceBases(history.filter(row => row.date !== addDays(today, -16)), benchmark, today, addDays(today, -1));
  assert.equal(missing.overheat, null);
  assert.equal(intradayPriceBases(history, benchmark, today, today), null);
});

test("quote preview updates with the regular quote and excludes NXT, stale data and after-hours", () => {
  const cutoff = addDays(today, -1);
  const history = Array.from({ length: 41 }, (_, i) => ({ date: addDays(today, i - 41), close: 100 }));
  const intraday = intradayPriceBases(history, history, today, cutoff);
  const prices = priceChecks(history, history, cutoff);
  const row = { intraday, prices };
  const quote = { p: 159, st: "OPEN", at: new Date(now).toISOString() };
  const first = warningPriceView(row, quote, null, now);
  assert.equal(first.prices.checks[1].pricePass, false);
  assert.equal(warningPriceView(row, { ...quote, p: 160 }, null, now).prices.checks[1].pricePass, true);
  assert.equal(warningPriceView(row, { ...quote, nxt: true }, null, now).prices, prices);
  assert.equal(warningPriceView(row, quote, null, now + 180001).prices, prices);
  const after = Date.parse(today + "T16:00:00+09:00");
  assert.equal(warningPriceView(row, { ...quote, at: new Date(after).toISOString() }, null, after).prices, prices);
  assert.equal(warningPriceView({ ...row, intraday: { ...intraday, date: cutoff } }, quote, null, now).prices, prices);
  assert.deepEqual([1999, 2001, 4999, 5001, 175520, 199999, 200001, 500001]
    .map(kosdaqPriceLevel), [1999, 2005, 5000, 5010, 175600, 200000, 200500, 501000]);
});

test("short-heat metrics compare two sessions against the forty before the test date", () => {
  const codes = Array.from({ length: 41 }, (_, index) => addDays(today, index - 40).replaceAll("-", ""));
  const prices = parseRegularBars(codes.map((dt, index) => ({
    dt, cur_prc: index === 40 ? "-130" : "100", high_pric: index === 40 ? "150" : "110",
    low_pric: index === 40 ? "100" : "90", trde_qty: "10", trde_prica: "1",
  })));
  const integrated = prices.map((row, index) => ({ ...row,
    value: index === 40 ? 14_300_000 : 1_000_000,
  }));
  const shares = new Map(prices.map(row => [row.date, 1000]));
  const adjusted = prices.map((row, index) => ({ ...row, close: index === 40 ? 130 : 50 }));
  const result = shortHeatMetrics(prices, prices, integrated, shares, today);
  assert.equal(result.averageClose, 100);
  assert.equal(result.close, 130);
  assert.equal(result.nextAlertBases[5].date, addDays(today, -4));
  assert.equal(result.alertBases[5].date, addDays(today, -5));
  assert.equal(result.volatility > 1.49 && result.volatility < 1.51, true);
  assert.equal(result.turnover > 5.99 && result.turnover < 6.01, true);
  assert.equal(shortHeatMetrics(prices, adjusted, integrated, shares, today).averageClose, 50);
  adjusted.at(-1).close = 131;
  assert.equal(shortHeatMetrics(prices, adjusted, integrated, shares, today, { intraday: true }).averageClose, 50);
  assert.equal(shortHeatMetrics(prices, [], integrated, shares, today).averageClose, null);
  assert.equal(shortHeatMetrics(prices, prices, integrated.slice(1), shares, today).turnover, null);
  assert.equal(shortHeatMetrics(prices.slice(1), prices, integrated, shares, today), null);
});

test("next-session maximum drops the outgoing close and annual anchors use the adjusted KRX series", () => {
  const bars = Array.from({ length: 41 }, (_, i) => ({
    date: addDays(today, i - 40), close: i === 26 ? 400 : i === 32 ? 180 : 100,
    high: 500, low: 50, volume: 1, value: 100,
  }));
  const annualDate = addDays(today, -365);
  const adjusted = [{ date: annualDate, close: 3578 }, ...bars];
  const metrics = shortHeatMetrics(bars, adjusted, [], new Map(), today);
  assert.equal(metrics.high14, 400);
  assert.equal(metrics.nextHigh14, 180);
  assert.deepEqual(metrics.annualBases, { [annualDate]: 3578 });
});

test("short-heat price follows the live KRX quote and late or missing metrics are dated", () => {
  const closed = { date: "2026-11-26", close: 110 };
  const feed = { live: { date: today, close: 125, turnover: 4.5, volatility: 1.3 },
    closed, checkedAt: new Date(now - 300000).toISOString() };
  const quote = { p: 127, at: new Date(now).toISOString(), st: "OPEN" };
  assert.equal(shortHeatView({}, quote, feed, now).close, 127);
  assert.equal(shortHeatView({}, { ...quote, nxt: true }, feed, now), closed);
  assert.equal(shortHeatView({}, quote, { ...feed, checkedAt: new Date(now - 721000).toISOString() }, now), closed);
  assert.equal(shortHeatView({ prices: { date: today, close: 123, overheat: { average: 100 } } }, quote, null, now).averageClose, 100);
});

test("a same-date finalized Kiwoom comparison supersedes yesterday and uses its own KRX anchors", () => {
  const ended = Date.parse("2026-11-27T16:00:00+09:00");
  const yesterday = "2026-11-26";
  const history = Array.from({ length: 42 }, (_, index) => ({ date: addDays(today, index - 42), close: 100 }));
  const row = { prices: priceChecks(history, history, yesterday),
    intraday: intradayPriceBases(history, history, today, yesterday) };
  const officialClose = { date: today, close: 174500, high14: 164500,
    alertBases: { 3: { date: addDays(today, -3), close: 121500 },
      5: { date: addDays(today, -5), close: 111100 }, 15: { date: addDays(today, -15), close: 99100 } } };
  const market = { p: 708.99, st: "CLOSE", at: "2026-11-27T15:30:00+09:00" };
  const top = { p: 180000, nxt: true, at: "2026-11-27T16:00:00+09:00" };
  const view = warningPriceView(row, top, market, ended, { closed: officialClose });
  assert.equal(view.prices.date, today);
  assert.equal(view.prices.close, 174500);
  assert.equal(check(view.prices, "short").cutoffPrice, 177760);
  const summary = warningActions(view.prices, "KOSDAQ");
  assert.equal(summary.nearest.cutoffPrice, 177800);
  assert.equal(summary.hit.length, 0);
  assert.deepEqual(summary.additional.map(rule => rule.id).sort(), ["mediumAccounts", "shortAccounts"]);
  const yes = warningPriceView(row, top, market, ended, { closed: { ...officialClose, close: 177800 } });
  assert.equal(warningActions(yes.prices, "KOSDAQ").hit[0].id, "short");
  assert.equal(warningPriceView(row, top, market, ended).prices.date, yesterday);
  const withoutIndexBasis = warningPriceView({ prices: row.prices }, top, market, ended, { closed: officialClose });
  assert.equal(withoutIndexBasis.prices.date, today);
  assert.equal(check(withoutIndexBasis.prices, "short").cutoffPrice, 177760);
  assert.equal(check(withoutIndexBasis.prices, "short").indexReturn, null);
  assert.equal(withoutIndexBasis.prices.annual, null);
  assert.equal(nextWarningPrice(check(view.prices, "short"), { date: "2026-11-23", close: 115300 }, "KOSDAQ"), 184500);
  assert.equal(nextWarningPrice(check(view.prices, "shortAccounts"), { date: "2026-11-23", close: 115300 }, "KOSDAQ"), 167200);
});

test("Monday's thresholds are ready before the first KRX trade and stay pending through quote outages", () => {
  const monday = "2026-11-30";
  const friday = "2026-11-27";
  const anchor = { date: "2026-11-23", close: 115300 };
  const plan = { date: monday, tradingSession: true, previousDate: friday, previousClose: 174000,
    checks: [
      { id: "shortAccounts", days: 5, threshold: 45, baseDate: anchor.date, prior: 114500 },
      { id: "medium", days: 15, threshold: 100 },
    ],
    overheat: { average: 103120 }, annual: { baseDate: "2025-11-28", baseClose: 60200, baseIndex: 912.67 } };
  const closed = { date: friday, close: 174500, nextAlertBases: { 5: anchor }, nextHigh14: 174500,
    nextAverageClose: 102942.5, annualBases: { "2025-11-28": 60200 } };
  const old = { date: friday, close: 174500, checks: [] };
  const snapshot = { closed };
  const at = Date.parse(monday + "T08:45:00+09:00");
  const nxt = { p: 174700, nxt: true, st: "OPEN", at: new Date(at).toISOString() };
  const index = { p: 708.99, st: "PREOPEN", at: nxt.at };
  for (const row of [{ intraday: plan, prices: old }, { nextSession: plan, prices: old }]) {
    const missing = warningPriceView(row, nxt, index, at, null);
    assert.equal(missing.prices.checks[0].cutoffPrice, null);
    assert.equal(missing.prices.annual, null);
    assert.equal(missing.previousClose, undefined);
    const unconfirmed = warningPriceView({ ...row, prices: { ...old, date: monday, close: 174000 } }, null, null, at + 8*3600000, snapshot);
    assert.equal(unconfirmed.pending, true);
    assert.equal(unconfirmed.prices.close, null);
    const liveAt = at + 3600000;
    const liveOnly = warningPriceView(row, { ...nxt, nxt: false, at: new Date(liveAt).toISOString() }, null, liveAt, null);
    assert.equal(liveOnly.prices.checks[0].cutoffPrice, null);
    for (const stamp of [at, at + 3600000, at + 8 * 3600000]) {
      const view = warningPriceView(row, nxt, index, stamp, snapshot);
      assert.equal(view.prices.date, monday);
      assert.equal(view.prices.close, null);
      assert.equal(view.prices.checks[0].pricePass, null);
      assert.equal(kosdaqPriceLevel(view.prices.checks[0].cutoffPrice), 167200);
      assert.equal(view.prices.checks[1].cutoffPrice, null);
      assert.equal(view.previousClose, 174500);
      const heat = shortHeatView(view, nxt, snapshot, stamp);
      assert.equal(heat.date, monday);
      assert.equal(heat.close, null);
      assert.equal(heat.averageClose, 102942.5);
    }
    const live = warningPriceView(row, { ...nxt, nxt: false, at: new Date(at+3600000).toISOString() }, null, at+3600000, snapshot);
    assert.equal(live.intraday, true);
    assert.equal(live.prices.checks[0].prior, 115300);
    assert.equal(warningPriceView(row, null, null, at - 86400000, snapshot).prices.date, friday);
  }
});

test("a confirmed reopening follows the previous exchange session across a long holiday", () => {
  const last = "2025-10-02";
  const history = Array.from({length:45}, (_,i)=>({date:addDays(last,i-44),close:100+i}));
  const next = "2025-10-10";
  assert.equal(intradayPriceBases(history,history,next,last,last).previousDate,last);
  assert.equal(intradayPriceBases(history,history.slice(0,-1),next,last,last),null);
});

test("a finalized historical comparison uses KRX yearly closes with the matching market index", () => {
  const yearDate = "2025-11-27";
  const settled = { date: today, close: 2500, checks: [], annual: { baseDate:yearDate, stockReturn:-25, indexReturn:-20, cutoffPrice:9900 } };
  const closed = {date:today, close:2580, high14:2600, annualBases:{[yearDate]:3570}};
  const view = warningPriceView({prices:settled},null,null,Date.parse("2026-11-28T08:00:00+09:00"),{closed});
  assert.equal(kosdaqPriceLevel(view.prices.annual.cutoffPrice),10000);
  assert.equal(view.prices.annual.stockReturn,100*(2580-3570)/3570);
});

test("status and price-only signals use the session KRX close, tick and current-price denominator", () => {
  const at = Date.parse(today + "T16:00:00+09:00");
  const base = {date: "2026-11-20", close: 15370};
  const official = { complete: true, active: [], upcoming: [] };
  const rule = {id:"short", days:5, threshold:60, multiple:5, baseDate:base.date};
  const account = {id:"shortAccounts", days:5, threshold:45, baseDate:base.date};
  const record = { official, intraday:{date:today,tradingSession:true,checks:[rule,account]} };
  const feed = {officialDate:today,checkedAt:new Date(at).toISOString(),stocks:{A:record}};
  const chip = (price) => marketWarningBadge(feed,"A",at,null,null,{closed:{date:today,close:price,alertBases:{5:base}}});
  assert.equal(chip(23000).detail,"");
  assert.equal(chip(24000).label,"현재 미지정");
  assert.equal(compactMarketWarning(chip(24000)), "주의 후보 근접");
  assert.equal(chip(24000).detail,"투자주의 후보");
  assert.equal(chip(24000).progress,"24,600원까지 2.50% 남음");
  assert.match(chip(24000).hint,/24,600원.*600원/);
  assert.equal(chip(24600).detail,"투자주의 후보");
  assert.equal(chip(24600).progress,"5거래일 +60% 도달");
  assert.equal(compactMarketWarning(chip(24600)), "주의 후보 도달");
  assert.equal(marketWarningBadge(feed,"A",at,{nxt:true,p:28000}).detail,"");
  official.active=[row("attention",today,null,stock.name,"소수계좌"),row("attention",today,null,stock.name,"투자경고 지정예고")];
  assert.equal(chip(23000).detail,"투자경고 지정예고");
  assert.equal(compactMarketWarning(chip(23000)), "주의/경고예고");
  official.active=[];
  official.monitoring={effective:today,end:today,rules:[{id:"short",high:false}]};
  assert.equal(chip(24000).detail,"투자경고 지정예고");
  assert.equal(chip(24000).progress,"24,600원까지 2.50% 남음");
  official.monitoring.rules=[{id:"short",high:true}];
  const high = marketWarningBadge(feed,"A",at,null,null,{closed:{date:today,close:28000,high14:26500,alertBases:{5:base}}});
  assert.equal(high.detail,"투자경고 지정예고");
  assert.equal(compactMarketWarning(high), "경고예고");
  assert.equal(high.progress,"26,500원 가격 기준 도달");
  assert.match(high.hint,/기준 26,500원/);
  official.monitoring.end=addDays(today,-1);
  assert.equal(chip(24000).detail,"투자주의 후보");
  assert.equal(chip(24000).progress,"24,600원까지 2.50% 남음");
});

test("monitoring continues through the documented deadline and keeps independent price routes", () => {
  const prior = row("attention",addDays(today,-3),null,stock.name,"투자경고 지정예고");
  const results = {attention:{rows:[prior]},warning:{rows:[]},danger:{rows:[]}};
  const key = [prior.level,prior.announced,prior.effective,prior.reason].join("/");
  const terms = {end:today, rules:["shortAccounts","short"], allPriceRoutes:true,
    priceOnlyRules:["short"], highByRule:{shortAccounts:true,short:true}};
  const tracked = {[key]:{terms}};
  const official = officialForStock(stock,results,today,dates,tracked);
  assert.equal(official.active.length,0);
  assert.deepEqual(official.monitoring.rules,[{id:"short",high:true}]);
  assert.equal(officialForStock(stock,results,addDays(today,1),dates,tracked).monitoring,undefined);
  results.warning.rows.push(row("warning",today));
  assert.equal(officialForStock(stock,results,today,dates,tracked).monitoring,undefined);
});
