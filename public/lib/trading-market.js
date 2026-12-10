import { pct } from "./calc.js";
import { filingSummary } from "./financials.js";
import { relayUrl } from "./relay.js";
import { acceptsListingQuote, isNxtPremarket, selectNxtPremarket } from "./quote-status.js";

export function tradeMarket(stock, live, pre, filing) {
  const row = live?.q?.[stock.id];
  let q = stock.q || {};
  if (row?.[0] > 0 && acceptsListingQuote(stock.listingDate, row[5]) && Number.isFinite(Date.parse(row[5])) && !(Date.parse(row[5]) < Date.parse(q.at))) {
    q = { p:row[0], chg:row[1], cap:row[3] ?? row[2], tv:row[4], at:row[5] };
  }
  const b = stock.b || {};
  const ext = pre?.[stock.id];
  return { price:ext?.p ?? q.p, chg:ext?.chg ?? q.chg, at:ext?.at ?? q.at, cap:q.capKrw ?? q.cap, tv:q.tv,
    w1:pct(q.p,b.w1), m1:pct(q.p,b.m1), m3:pct(q.p,b.m3), ytd:pct(q.p,b.ytd),
    dd:b.hi52 > 0 && q.p > 0 ? pct(q.p,Math.max(b.hi52,q.p)) : null,
    revTtm:filing?.revTtm, opTtm:filing?.opTtm };
}
export function filingsMap(data) {
  return new Map((data?.stocks || []).map(s => [s.id,filingSummary(s.finance)]));
}
export function premarket(live) {
  if (!live?.nxtPre || !isNxtPremarket(Date.now())) return null;
  return selectNxtPremarket(live.nxtPre,Object.keys(live.nxtPre).filter(id => live.q?.[id] && live.q[id][6] !== "OPEN"));
}
export function intervalReturn(market, window, end) {
  if (!window?.basePrice || !market.price || !end) return null;
  const at = Date.parse(market.at), cutoff = Date.parse(end);
  // Keep a new session quote or a delayed public baseline out of an old minute window.
  if (!Number.isFinite(at) || at < Date.parse(window.baseAt) || at > cutoff + 120000 ||
      new Date(at + 32400000).toISOString().slice(0,10) !== new Date(cutoff + 32400000).toISOString().slice(0,10)) return null;
  return pct(market.price,window.basePrice);
}

async function external(url) {
  const r = await fetch(url,{cache:"no-store",signal:AbortSignal.timeout(7000)});
  if (!r.ok) throw Error("조회 지연");
  return r.json();
}
export function publicIntervals(meta, expectedCodes) {
  let relay, discovered = 0, lastFallback = 0, fallback;
  function complete(board) {
    const expected = expectedCodes();
    if (!expected.length || !Array.isArray(board?.rows) || !Number.isFinite(Date.parse(board.asOf))) return false;
    const codes = new Set(board.rows.map(row => row.code));
    return codes.size === board.rows.length && expected.every(code => codes.has(code));
  }
  return async () => {
    if (Date.now() - discovered > 60_000) {
      discovered = Date.now();
      try { relay = relayUrl((await external(meta.live.relayConfig)).url); } catch { relay = null; }
    }
    if (relay) {
      try { const board = await external(relay + "?trading=1"); if (complete(board)) return board; } catch { /* try cloud */ }
    }
    if (!fallback || Date.now() - lastFallback >= 60_000) {
      lastFallback = Date.now();
      const liveUrl = "https://raw.githubusercontent.com/" + meta.live.repo + "/live/live.json?slot=" + Math.floor(Date.now()/60000);
      const candidates = await Promise.allSettled([external(liveUrl).then(data=>data.trading),external("data/trading-quotes.json")]);
      fallback = [...candidates.filter(r=>r.status==="fulfilled").map(r=>r.value),fallback].filter(complete)
        .sort((a,b)=>Date.parse(b.asOf)-Date.parse(a.asOf))[0];
    }
    if (!fallback) throw Error("구간 자료 없음");
    return fallback;
  };
}
