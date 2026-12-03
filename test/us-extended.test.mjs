import test from "node:test";
import assert from "node:assert/strict";
import { fetchRealtime } from "../src/naver.mjs";
import { activeSessions } from "../src/sessions.mjs";
import { LocalLive } from "../src/live-local.mjs";
import { publicQuotes } from "../src/public-relay.mjs";
import { acceptUsQuote, latestUsExtended, isUsExtendedOpen } from "../public/lib/us-session.js";
import { pct } from "../public/lib/calc.js";

const regular = { p: 100, at: "2026-01-07T16:00:00-05:00", st: "CLOSE" };
const post = { p: 97, at: "2026-01-07T19:20:00-05:00", session: "post", open: true };
const pre = { p: 103, at: "2026-01-08T04:10:00-05:00", session: "pre", open: true };
const clock = Date.parse(pre.at);

test("a preopen status tick cannot eclipse a confirmed premarket fill or its official close", () => {
  const placeholder = { st: "PREOPEN", at: "2026-01-08T03:59:55-05:00" };
  const confirmed = { ...regular, st: "CLOSE", ext: pre };
  assert.equal(acceptUsQuote(undefined, placeholder), true);
  assert.equal(acceptUsQuote(placeholder, confirmed), true);
  assert.equal(acceptUsQuote(confirmed, placeholder), false);
  assert.equal(acceptUsQuote({ st: "OPEN", at: "2026-01-08T09:30:01-05:00" }, confirmed), false);
  assert.equal(acceptUsQuote(placeholder, { ...confirmed, ext: post }), false);
});

test("extended fills reference the latest regular close and survive a feed handoff", () => {
  assert.deepEqual(latestUsExtended(regular, [pre, post], clock), pre);
  assert.deepEqual(latestUsExtended(regular, [post, pre, undefined], clock), pre);
  assert.ok(Math.abs(pct(pre.p, regular.p) - 3) < 1e-9);
  assert.ok(Math.abs(pct(post.p, regular.p) + 3) < 1e-9);
  assert.deepEqual(latestUsExtended({ ...regular, st: "OPEN" }, [pre], clock), pre);
  const openingFill = { ...regular, st: "OPEN", at: "2026-01-08T09:30:01-05:00" };
  assert.equal(latestUsExtended(openingFill, [pre], Date.parse(openingFill.at)), null);
  assert.equal(latestUsExtended({ ...regular, at: pre.at }, [pre], clock), null);
  for (const bad of [{ p: 0 }, { p: null }, { at: "not-time" }, { at: "2026-01-09T15:00:00Z" }, { session: "unknown" }])
    assert.equal(latestUsExtended(regular, [{ ...pre, ...bad }], clock), null);
  assert.equal(isUsExtendedOpen(pre, clock), true);
  assert.equal(isUsExtendedOpen(post, clock), false);
  assert.equal(isUsExtendedOpen(post, Date.parse(post.at)), true);
  assert.equal(isUsExtendedOpen(post, Date.parse("2026-01-07T20:00:00-05:00")), false);
  assert.equal(isUsExtendedOpen({ ...pre, open: false }, clock), false);
});

test("US listing exchange, regular quote and shared local/public extended packet", async () => {
  const raw = { reutersCode: "PANW.O", closePrice: "100", marketStatus: "CLOSE", localTradedAt: regular.at,
    stockExchangeType: { nationType: "USA" },
    overMarketPriceInfo: { overPrice: "97", localTradedAt: post.at, tradingSessionType: "AFTER_MARKET", overMarketStatus: "OPEN" } };
  const fetchImpl = async () => ({ ok: true, json: async () => ({ datas: [raw,
    { ...raw, reutersCode: "OTHER", overMarketPriceInfo: null },
    { ...raw, reutersCode: "JP.T", stockExchangeType: { nationType: "JPN" } }] }) });
  const quotes = await fetchRealtime("GL", ["PANW.O","OTHER","JP.T"], { fetchImpl });
  assert.deepEqual(quotes["PANW.O"].ext, post);
  assert.equal(quotes["PANW.O"].p, 100);
  assert.ok(!quotes.OTHER.ext && !quotes["JP.T"].ext);
  const local = new LocalLive({ universe: { stocks: [{ id: "PANW", kind: "GL", market: "NASDAQ" }] } });
  local.base.PANW = quotes["PANW.O"];
  const packet = local.snapshot();
  packet.naver.at = packet.asOf;
  assert.deepEqual(packet.usExt.PANW, post);
  assert.deepEqual(publicQuotes(packet, ["PANW"]).usExt.PANW, post);
  assert.deepEqual(publicQuotes(packet, ["OTHER"]).usExt, {});
});

test("cloud polling covers extended hours on both sides of DST and Friday evening", () => {
  for (const offset of ["2026-01-09T", "2026-07-10T"]) {
    const zone = offset.includes("-01-") ? "-05:00" : "-04:00";
    for (const [time, expected] of [["03:59",false],["04:00",true],["09:30",true],["19:59",true],["20:31",true],["20:40",false]])
      assert.equal(activeSessions(new Date(offset + time + ":00" + zone)).us, expected);
  }
  assert.equal(activeSessions(new Date("2026-01-10T05:00:00-05:00")).us, false);
});
