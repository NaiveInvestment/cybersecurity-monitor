import assert from "node:assert/strict";
import test from "node:test";
import { marketWarningBoard, priceProximity } from "../public/lib/warning-board.js";

const today = "2026-12-07";
const now = Date.parse(`${today}T17:00:00+09:00`);
const stock = (id, name = id, kind = "KR") => ({ id, name, kind, market: "KOSDAQ" });
const official = (active = [], complete = true, upcoming = []) => ({ active, complete, upcoming });
const notice = (level, effective = today, extra = {}) => ({ level, effective, ...extra });
const rule = (id, days, threshold, cutoffPrice, close) =>
  ({ id, days, threshold, multiple: 5, cutoffPrice, pricePass: close >= cutoffPrice });
const prices = (close, targets) => ({
  date: today, close,
  checks: [
    rule("quick", 3, 100, targets[0], close),
    rule("short", 5, 60, targets[1], close),
    rule("medium", 15, 100, targets[2], close),
  ].filter(r => Number.isFinite(r.cutoffPrice)),
});
const feed = stocks => ({ officialDate: today, checkedAt: new Date(now).toISOString(), stocks });

test("board keeps actual designations, price checks and incomplete notices separate", () => {
  const rows = {
    danger: { official: official([notice("attention"), notice("danger", today, { released: "2026-12-21" })]) },
    caution: { official: official([notice("attention", today, { reason: "종가급변" }), notice("attention", today, { reason: "종가급변" })]) },
    next: { official: official([], true, [notice("warning", "2026-12-08")]), prices: prices(1000, [1100, 1100, 1100]) },
    hit: { official: official(), prices: prices(1000, [960, 1040, 1100]) },
    near: { official: official(), prices: prices(1000, [1040, 1100, 1200]) },
    below: { official: official(), prices: prices(1000, [1060, 1100, 1200]) },
    missing: { official: official([], false), prices: prices(1000, [960, 1040, 1100]) },
    overseas: { official: official([notice("danger")]) },
  };
  const stocks = Object.keys(rows).map(id => stock(id, id, id === "overseas" ? "GL" : "KR"));
  const board = marketWarningBoard(stocks, feed(rows), {}, null, now);
  assert.equal(board.total, 7);
  assert.deepEqual(board.active.map(row => row.stock.id), ["danger", "caution"]);
  assert.equal(board.active[0].schedule.fields.at(-1).label, "확정 해제일");
  assert.deepEqual(board.active[1].reasons, ["종가급변"]);
  assert.deepEqual(board.watch.map(row => row.stock.id), ["next", "hit", "near", "below"]);
  assert.deepEqual(board.watch.map(row => row.proximity.state), ["below", "hit", "near", "below"]);
  assert.deepEqual(board.waiting.map(row => row.stock.id), ["missing"]);
  const stale = marketWarningBoard(stocks, feed(rows), {}, null, now + 12 * 3600000 + 1);
  assert.equal(stale.active.length + stale.watch.length, 0);
  assert.equal(stale.waiting.length, 7);
});

test("price proximity measures the rise from the comparison price to the tick-rounded cutoff", () => {
  const id = stock("sample");
  const hit = priceProximity({ prices: prices(1000, [995, 1010, 1120]) }, id, null, null, now);
  assert.equal(hit.state, "hit");
  assert.equal(hit.rule.cutoffPrice, 995);
  assert.equal(hit.remaining, 0);
  const near = priceProximity({ prices: prices(10000, [10497, 11000, 12000]) }, id, null, null, now);
  assert.equal(near.rule.cutoffPrice, 10500);
  assert.equal(near.state, "near");
  assert.ok(Math.abs(near.remaining - 5) < 1e-8);
  const partial = priceProximity({ prices: prices(10000, [10497]) }, id, null, null, now);
  assert.equal(partial.state, "partial");
  assert.equal(partial.complete, false);
  assert.equal(priceProximity(null, id, null, null, now).state, "unknown");
});
