import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT, loadTrackedUniverse } from "../src/universe.mjs";
import { createTradingQuotes } from "../src/trading-quotes.mjs";
import { relayUrl } from "../public/lib/relay.js";

const stocks = loadTrackedUniverse().stocks.filter(s => s.kind === "KR");
const codes = new Set(stocks.map(s => s.code));
const base = "https://naiveinvestment.github.io/cybersecurity-monitor";
async function json(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!r.ok) throw Error("Unavailable");
  return r.json();
}
async function relay() {
  const config = await json("https://raw.githubusercontent.com/NaiveInvestment/cybersecurity-monitor/relay/relay.json");
  const url = relayUrl(config.url);
  if (!url) throw Error("No relay");
  return json(url + "?trading=1");
}
const candidates = await Promise.allSettled([
  createTradingQuotes(stocks)(), relay(), json(base + "/data/trading-quotes.json")
]);
const data = candidates.filter(r => r.status === "fulfilled").map(r => r.value)
  .filter(d => d?.rows?.length === codes.size && new Set(d.rows.map(r => r.code)).size === codes.size && d.rows.every(r => codes.has(r.code)) && Number.isFinite(Date.parse(d.asOf)))
  .sort((a, b) => Date.parse(b.asOf) - Date.parse(a.asOf) ||
    b.rows.filter(r => r.available).length - a.rows.filter(r => r.available).length)[0];
if (data) {
  const folder = join(ROOT, "_site", "data");
  await mkdir(folder, { recursive:true });
  await writeFile(join(folder, "trading-quotes.json"), JSON.stringify(data));
  console.log("Trading baseline:", data.asOf, data.rows.length);
} else {
  console.log("Minute data unavailable for this build. The board will try the live feed.");
}
