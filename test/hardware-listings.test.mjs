import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { fmtPrice, fmtLocalMillion } from "../public/common.js";
import { quoteMarket } from "../public/lib/quote-status.js";
import { loadUniverse } from "../src/universe.mjs";

test("overseas security hardware keeps listing currency, group and quote destination", () => {
  const stocks = new Map(loadUniverse().stocks.map(row => [row.id, row]));
  const { overseas } = JSON.parse(readFileSync(new URL("../public/data/links.json", import.meta.url)));
  for (const [id, market, unit, sign] of [
    ["HO", "FR", "EUR", "€"], ["IFX", "DE", "EUR", "€"], ["3529", "TW", "TWD", "NT$"],
    ["NXPI", "US", "USD", "$"], ["STM", "US", "USD", "$"], ["MCHP", "US", "USD", "$"], ["RMBS", "US", "USD", "$"],
  ]) {
    const stock = stocks.get(id);
    assert.ok(overseas[id].includes("hardware"));
    assert.equal(quoteMarket(stock), market);
    assert.equal(stock.cur, unit);
    assert.ok(fmtPrice(1234, stock.cur).startsWith(sign));
    assert.ok(fmtLocalMillion(1234, stock.cur).startsWith(sign));
    assert.ok(stock.url.includes(stock.code));
  }
});