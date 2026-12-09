import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadUniverse, ROOT } from "../src/universe.mjs";
import { buildGroups, periodReturn, rankGroups, stockMatcher } from "../public/lib/links.js";

const links = JSON.parse(readFileSync(join(ROOT, "public", "data", "links.json"), "utf8"));
const positions = JSON.parse(readFileSync(join(ROOT, "public", "data", "positions.json"), "utf8"));

test("links.json: 해외 종목 전부가 레이어에 있고 참조가 모두 유효하다", () => {
  const universe = loadUniverse().stocks;
  const groups = new Set(links.groups.map((group) => group.id));
  const overseas = universe.filter((stock) => stock.kind === "GL").map((stock) => stock.id);
  const domestic = new Set(universe.filter((stock) => stock.kind === "KR").map((stock) => stock.id));
  assert.deepEqual(Object.keys(links.overseas).sort(), [...overseas].sort());
  for (const [id, ids] of Object.entries(links.overseas)) {
    assert.ok(ids.length > 0, id);
    for (const group of ids) assert.ok(groups.has(group), `${id}: ${group}`);
  }
  for (const [group, items] of Object.entries(links.domesticTheme)) {
    assert.ok(groups.has(group), group);
    for (const item of items) assert.ok(domestic.has(item.id) && item.product, item.id);
  }
  for (const stock of positions.stocks) {
    for (const role of [stock.role, ...(stock.other || [])]) assert.ok(groups.has(role), `${stock.id}: ${role}`);
  }
  assert.equal(new Set(links.groups.map((group) => group.id)).size, links.groups.length);
});

const stock = (id, extra) => ({ id, name: id, cur: "USD", ...extra });

test("periodReturn: 1일은 등락률, 1주와 1개월은 기준가 대비", () => {
  const row = stock("A", { q: { p: 110, chg: 2.5 }, b: { w1: 100, m1: 220 } });
  assert.equal(periodReturn(row, "1D"), 2.5);
  assert.ok(Math.abs(periodReturn(row, "1W") - 10) < 1e-9);
  assert.ok(Math.abs(periodReturn(row, "1M") + 50) < 1e-9);
  assert.equal(periodReturn(stock("B", { q: { p: null } }), "1D"), null);
  assert.equal(periodReturn(stock("C", { q: { p: 10, chg: 1 }, b: {} }), "1W"), null);
});

test("buildGroups: 해외 동일가중 평균, 국내 주력 우선과 테마 종목", () => {
  const snapshot = { stocks: [
    stock("X", { q: { p: 1, chg: 10 } }), stock("Y", { q: { p: 1, chg: -2 } }), stock("Z", { q: { p: 1, chg: null } }),
    stock("k1", { cur: "KRW", q: { p: 1, chg: 3 } }), stock("k2", { cur: "KRW", q: { p: 1, chg: 1 } }),
    stock("k3", { cur: "KRW", q: { p: 1, chg: -4 } }),
  ] };
  const data = {
    groups: [{ id: "net", label: "네트워크 방어" }, { id: "quantum", label: "양자보안" }, { id: "transfer", label: "망연계" }],
    overseas: { X: ["net"], Y: ["quantum", "net"], Z: ["net"] },
    domesticTheme: { quantum: [{ id: "k3", product: "칩" }, { id: "k2", tier: "related", product: "PQC 신사업" }] },
  };
  const roles = { stocks: [{ id: "k1", role: "net", other: [] }, { id: "k2", role: "data", other: ["net"] }, { id: "k3", role: "transfer" }] };
  const groups = buildGroups(snapshot, roles, data, "1D");
  const net = groups.find((group) => group.id === "net");
  assert.deepEqual(net.overseas.map((row) => row.id), ["X", "Y", "Z"]);
  assert.equal(net.overseasAvg, 4);
  assert.deepEqual(net.domestic.map((row) => [row.id, row.tier]), [["k1", "core"], ["k2", "related"]]);
  assert.equal(net.domesticAvg, 3);
  assert.equal(net.overseas.find((row) => row.id === "X").primary, true);
  assert.equal(net.overseas.find((row) => row.id === "Y").primary, false);
  const quantum = groups.find((group) => group.id === "quantum");
  assert.deepEqual(quantum.domestic.map((row) => [row.id, row.tier, row.product]), [["k3", "theme", "칩"], ["k2", "related", "PQC 신사업"]]);
  assert.equal(quantum.domesticAvg, -4);
  assert.equal(quantum.theme, true);
  assert.equal(net.theme, false);
  assert.equal(quantum.overseasAvg, -2);
  const transfer = groups.find((group) => group.id === "transfer");
  assert.equal(transfer.overseasAvg, null);
  assert.deepEqual(rankGroups(groups).map((group) => group.id), ["net", "quantum", "transfer"]);
});

test("stockMatcher: 이름, 영문명, 티커 일부와 대소문자 무시", () => {
  const byId = new Map([["LAES", { id: "LAES", name: "SEALSQ", nameEn: "SEALSQ" }], ["456010", { id: "456010", name: "아이씨티케이" }]]);
  assert.equal(stockMatcher("", byId), null);
  assert.equal(stockMatcher("sealsq", byId)("LAES"), true);
  assert.equal(stockMatcher("아이씨티", byId)("456010"), true);
  assert.equal(stockMatcher("4560", byId)("456010"), true);
  assert.equal(stockMatcher("btq", byId)("LAES"), false);
});
