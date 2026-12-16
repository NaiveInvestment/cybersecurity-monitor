import test from "node:test";
import assert from "node:assert/strict";
import { collectWarningLimits } from "../src/warning-limits.mjs";
import { marketWarningBoard } from "../public/lib/warning-board.js";

const today = "2026-12-16";
const stock = { code: "042510", name: "라온시큐어", id: "042510", kind: "KR", market: "KOSDAQ" };
const item = { level: "warning", name: stock.name, code: "04251", effective: "2026-12-02" };
const official = { attention: { rows: [] }, warning: { rows: [item] }, danger: { rows: [] } };
const quote = { symbolCode: "A042510", date: today, upperLimitPrice: 36250, basePrice: 27900 };
const limit = { date: today, price: 36250 };
const collect = (data, stocks = [stock]) => collectWarningLimits(official, stocks, today, async () => Response.json(data));

test("limits use the exact quote for the stock and trading date", async () => {
  assert.deepEqual(await collect(quote), { "042510": limit });
  for (const invalid of [{ date: "2026-12-15" }, { symbolCode: "A053800" }, { basePrice: 0 },
    { upperLimitPrice: 27000 }, { upperLimitPrice: "36250" }, { upperLimitPrice: null }]) {
    assert.deepEqual(await collect({ ...quote, ...invalid }), {});
  }
});

test("an unavailable price limit leaves the warning data independent", async () => {
  const fail = async () => { throw new Error("no quote"); };
  assert.deepEqual(await collectWarningLimits(official, [stock], today, fail), {});
  assert.deepEqual(await collectWarningLimits(official, [stock], today, async () => new Response("", { status: 503 })), {});
  let count = 0;
  await collectWarningLimits({ ...official, warning: { rows: [] } }, [stock], today, () => count++);
  assert.equal(count, 0);
});

test("the current warning selects risk, attention selects warning and risk has no higher designation", () => {
  const now = Date.parse(today + "T03:00:00Z");
  const forLevel = (level, upperLimit = limit) => {
    const status = { complete: true, active: [{ ...item, effective: today, level }], upperLimit };
    const warnings = { checkedAt: new Date(now).toISOString(), officialDate: today, stocks: { [stock.id]: { official: status } } };
    return marketWarningBoard([stock], warnings, {}, {}, now).active[0];
  };
  assert.equal(forLevel("attention").escalationStage, "warning");
  assert.equal(forLevel("warning").escalationStage, "danger");
  assert.equal(forLevel("danger").escalation, null);
  assert.deepEqual(forLevel("warning").upperLimit, limit);
  assert.equal(forLevel("warning", { date: "2026-12-15", price: 34000 }).upperLimit, null);
});
