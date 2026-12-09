import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));

export function loadSectorMembership() {
  const read = name => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
  const membership = read("sector-membership");
  const extra = read("sector-extra");
  const robot = read("kosdaq-robot-membership");
  const screened = read("kosdaq-sector-additions");
  const semiconductor = read("semiconductor-additions");
  const additions = { ...screened.groups, semi: semiconductor.stocks };
  const groups = [...membership.groups, robot, ...extra.groups].map(group => {
    const extraStocks = additions[group.id];
    if (!extraStocks) return group;
    const source = group.id === "semi" ? semiconductor : screened;
    const stocks = [...new Map([...group.stocks, ...extraStocks].map(stock => [stock.code, stock])).values()];
    const supplement = { asOf: source.asOf, source: source.source, count: stocks.length - group.stocks.length };
    return { ...group, supplement, stocks: stocks.map(({ code, name }) => ({ code, name })) };
  });
  return { ...membership, asOf: [membership.asOf, screened.asOf, semiconductor.asOf, robot.asOf, extra.asOf].sort().at(-1), groups };
}

export function comparisonSectorCodes() {
  return [...new Set(loadSectorMembership().groups.flatMap((group) => group.stocks.map((stock) => stock.code)))];
}

// universe.json을 화면과 수집기가 쓰는 평평한 목록으로 바꾼다. id는 국내 종목코드, 해외 티커.
export function loadUniverse(path = new URL("../universe.json", import.meta.url), quantum = []) {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const domesticIds = new Set(raw.domestic.map(row => row.code));
  const extra = quantum.filter(row => !domesticIds.has(row.id)).map(row => ({
    code: row.id, name: row.name, market: row.market, seg: row.seg, desc: row.product,
  }));
  const stocks = [
    ...[...raw.domestic, ...extra].map((row) => ({
      id: row.code, kind: "KR", code: row.code, name: row.name, market: row.market, country: "KR", cur: "KRW",
      seg: row.seg, desc: row.desc, aliases: [],
      ...(row.listingDate && { listingDate: row.listingDate }),
      url: `https://m.stock.naver.com/domestic/stock/${row.code}/total`,
    })),
    ...raw.overseas.map((row) => ({
      id: row.symbol, kind: "GL", code: row.yahoo || row.reuters, name: row.name, nameEn: row.nameEn, market: row.market,
      country: row.country, cur: row.cur, seg: row.seg, desc: row.desc, aliases: row.aliases || [], finExclude: row.finExclude || null,
      ...(row.yahoo && { provider: "yahoo" }),
      url: row.yahoo ? "https://finance.yahoo.com/quote/" + encodeURIComponent(row.yahoo) + "/" : `https://m.stock.naver.com/worldstock/stock/${row.reuters}/total`,
    })),
  ];
  const ids = new Set();
  for (const stock of stocks) {
    if (ids.has(stock.id)) throw new Error(`universe.json: 중복 id ${stock.id}`);
    ids.add(stock.id);
    if (!raw.segments.some((segment) => segment.id === stock.seg)) throw new Error(`universe.json: ${stock.id}의 분야 ${stock.seg}가 정의에 없음`);
  }
  return { asOf: raw.asOf, segments: raw.segments, countries: raw.countries, indices: raw.indices, stocks };
}

export function quantumMembers() {
  return JSON.parse(readFileSync(new URL("../data/quantum-members.json", import.meta.url), "utf8"));
}

// One feed subscription per stock, including companies shared by both pages.
export function loadTrackedUniverse() {
  return loadUniverse(undefined, quantumMembers());
}
