import test from "node:test";
import assert from "node:assert/strict";
import { marketTransitionNotices, parseDangerHaltPreview, parseEscalationPreview } from "../src/warning-transitions.mjs";
import { dangerHaltCheck, escalationPrice, marketWarningBoard } from "../public/lib/warning-board.js";

const stock = { id: "046970", code: "046970", name: "우리로", market: "KOSDAQ", kind: "KR" };
const notice = { level: "danger", effective: "2026-04-01", released: null, code: "04697", name: stock.name };
const date = "2026-04-15", baseDate = "2026-04-14", possibleHaltDate = "2026-04-16";
const source = "https://kind.krx.co.kr/external/2026/04/14/000885/20260414002169/70835.htm";
const text = `현재 투자위험종목으로서 <br> 정지예고일 | 2026년 04월 15일
  04월 15일 종가가 그 직전일(04월 14일) 종가보다 | 상승할 경우 04월 16일(1일간)
  매매거래가 정지됨(투자위험종목 지정중인 경우에 한함)`;
const dangerHaltPreview = { date, baseDate, possibleHaltDate, source };
const row = { official: { complete: true, active: [notice], transitions: { dangerHaltPreview } },
  officialClose: { date: baseDate, close: 20000 },
  intraday: { tradingSession: true, date, previousDate: baseDate, followingDate: possibleHaltDate } };
const check = (r, n = notice, s = stock, today = date) => dangerHaltCheck(r, n, s, today);

test("a further halt requires a distinct KRX risk notice and the exact prior close rule", () => {
  assert.deepEqual(parseDangerHaltPreview(text, source), dangerHaltPreview);
  for (const bad of [text.replace("현재 투자위험", "현재 투자경고"), text.replace("상승할", "10% 이상 상승할"),
    text.replace("15일 종가", "13일 종가"), text.replace("16일", "14일"), text.replace("14일", "31일")]) {
    assert.equal(parseDangerHaltPreview(bad, source), null);
  }
  assert.equal(parseDangerHaltPreview(text, source.replace("70835", "70833")), null);
  assert.equal(parseDangerHaltPreview(text, "https://example.org/70835.htm"), null);
});

test("additional halt is the first tradable KOSDAQ tick above the confirmed close", () => {
  for (const [close, expected] of [[1999,2000],[2000,2005],[4995,5000],[5000,5010],[20000,20050],[275000,275500]]) {
    assert.equal(check({ ...row, officialClose: { date: baseDate, close } }).price, expected);
  }
  assert.equal(check({ ...row, intraday: null }).price, undefined);
  assert.equal(check({ ...row, officialClose: { date: "2026-04-13", close: 1234 } }).price, undefined);
  assert.equal(check({ ...row, official: { ...row.official, complete: false } }), null);
  assert.equal(check({ ...row, official: { complete: true } }), null);
  assert.equal(check(row, { ...notice, level: "warning" }), null);
  assert.equal(check(row, { ...notice, released: possibleHaltDate }), null);
  assert.equal(check(row, notice, { market: "KOSPI" }), null);
  const now = Date.parse(date + "T01:00:00Z");
  const warnings = { checkedAt: new Date(now).toISOString(), officialDate: date, stocks: { [stock.id]: row } };
  const entry = marketWarningBoard([stock], warnings, {}, {}, now).active[0];
  assert.equal(entry.haltCheck.additional, true);
  assert.equal(entry.escalation, null);
});

test("an unchanged or stale close cannot be reported as having met the halt price", () => {
  const settled = close => ({ ...row, officialClose: { date, previousDate: baseDate, previousClose: 20000, close } });
  assert.equal(check(settled(20000)), null);
  assert.equal(check(settled(20050)).closeMet, true);
  assert.equal(check(settled(20050), notice, stock, "2026-04-17"), null);
});

test("same-day backup keeps the exact risk designation and rejects a conflicting halt", async () => {
  const official = { attention: { rows: [] }, warning: { rows: [] }, danger: { rows: [notice] } };
  const failed = async () => new Response(null, { status: 403 });
  const saved = { [stock.id]: { dangerHaltPreview } };
  const replay = transitions => marketTransitionNotices(official, [stock], date, failed, { date, official, transitions });
  assert.deepEqual(await replay(saved), saved);
  assert.deepEqual(await replay({ [stock.id]: { haltPreview: dangerHaltPreview } }), {});
  assert.deepEqual(await replay({ [stock.id]: { dangerHaltPreview: { ...dangerHaltPreview, baseDate: date } } }), {});
});

test("only an explicit joint KRX notice links a risk designation and a trading halt", () => {
  const url = "https://kind.krx.co.kr/external/2026/03/27/002568/20260327005176/70833.htm";
  const body = `투자위험종목 지정 및 매매거래가 정지될 수 있음
    3일 전날(T-3)의 종가보다 45% 이상 상승. 최근 15일 종가 중 최고가.
    종합주가지수 상승률의 5배 이상 (2026년 04월 10일까지)`;
  const run = content => {
    const day = "2026-03-30";
    const dangerPreview = parseEscalationPreview(content, url, "danger", day);
    return escalationPrice({ official: { complete: true, transitions: { dangerPreview } },
      officialClose: { date: "2026-03-27", close: 9000 },
      intraday: { tradingSession: true, date: day, previousDate: "2026-03-27", previousClose: 9000,
        high14: 9000, checks: [{ days: 3, multiple: 5, prior: 8000 }] } }, stock, "danger", null, day);
  };
  assert.equal(run(body).withHalt, true);
  assert.equal(run(body).price, 11600);
  assert.equal(run(body.replace("및 매매거래가 정지", "")).withHalt, undefined);
});
