import test from "node:test";
import assert from "node:assert/strict";
import { createTradingQuotes, periods, summarizeMinutes } from "../src/trading-quotes.mjs";
import { relatedNews } from "../public/lib/trading-news.js";

const end = Date.parse("2026-12-09T12:00:00+09:00") / 60000;
const bars = Array.from({ length: 120 }, (_, i) => ({ minute:end - 120 + i, amount: i + 1, price:2000 + i }));

test("rolling completed minutes compare nonoverlapping windows at one timestamp", () => {
  const result = summarizeMinutes([...bars, { minute:end, amount:1e8, price:0 }], end);
  assert.equal(result.price, 2119);
  periods.forEach((p, i) => {
    const current = p * (241 - p) / 2;
    const previous = current - p * p;
    const base = bars.at(-p - 1);
    assert.deepEqual(result.windows[i], { current, previous, rate:(current - previous) / previous * 100,
      basePrice:base.price, baseAt:new Date(base.minute * 60000).toISOString() });
  });
});
test("sparse minute rows, zero turnover, insufficient history, and date boundaries", () => {
  const rows = [bars[0], ...bars.slice(-5)];
  assert.equal(summarizeMinutes(rows, end).windows[0].previous, 0);
  assert.equal(summarizeMinutes(rows, end).windows[0].rate, null);
  assert.equal(summarizeMinutes([bars[0], bars.at(-10)], end).windows[0].rate, -100);
  const priorDay = { ...bars[0], minute: end - 1440 };
  assert.deepEqual(summarizeMinutes([priorDay, ...bars.slice(-5)], end).windows[0],
    { current:590, previous:null, rate:null, basePrice:null, baseAt:null });
  assert.equal(summarizeMinutes(bars.slice(-4), end).windows[0].current, null);
});
test("concurrent clients share a single scan and failed or stale symbols stay unavailable", async () => {
  let calls = 0;
  const names = ["normal", "failed", "old"].map(code => ({ code, name:code }));
  const get = createTradingQuotes(names, async code => {
    calls++;
    if (code === "failed") throw Error();
    return code === "old" ? bars.map(b => ({ ...b, minute:b.minute - 1440 })) : bars;
  }, () => (end + 100) * 60000);
  const [a, b] = await Promise.all([get(), get()]);
  assert.deepEqual(a, b);
  assert.equal(a.asOf, new Date(end * 60000).toISOString());
  assert.equal(calls, 3);
  assert.deepEqual(a.rows.map(r => r.available), [true, false, false]);
  assert.equal(a.rows[1].windows[0].rate, null);
  await get();
  assert.equal(calls, 3);
});
test("news includes an untagged S2W headline once, keeps publication order and ignores unrelated items", () => {
  const stocks = [{ code:"488280", name:"에스투더블유" }];
  const item = { t:"S2W, 신제품 출시", u:"https://example.org/1", s:"신문", d:"2026-12-09T00:03:00Z", k:[] };
  const older = { ...item, t:"공급 계약 체결", k:["488280"], d:"2026-12-08T11:00:00Z", u:"https://example.org/2" };
  assert.deepEqual(relatedNews([older, item, item, { ...item, t:"XS2W", u:"https://example.org/3" }], stocks)
    .map(a => [a.title, a.codes]), [[item.t, ["488280"]], [older.t, ["488280"]]]);
});
