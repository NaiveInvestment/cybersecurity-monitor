import assert from "node:assert/strict";
import test from "node:test";
import { createSectorCatalog, stocksForSectors, summarizeSector } from "../public/lib/sector-filters.js";

function stock(id, kind, p, chg, w1, m1) {
  return {id,kind,seg:"data",q:{p,chg,cap:9999},b:{w1,m1}};
}
const a=stock("A","KR",120,0,100,100);
const b=stock("B","KR",90,-10,0,100);
const c=stock("C","GL",70,10,70,null);
const d=stock("D","KR",null,null,null,null);
const primary={stocks:[a,b,c],segments:[{id:"data",label:"데이터"}]};
const quantum={stocks:[{...a,desc:"PQC 보안칩"},d]};
const catalog=createSectorCatalog(primary,quantum,{overseas:{C:["quantum"]}},false);

test("sector returns are equally weighted over valid members for each period, including zero returns",()=>{
  const row=summarizeSector(catalog.sectors[0],"ALL");
  assert.equal(row.size,3);
  assert.equal(row.periods["1D"].value,0);
  assert.equal(row.periods["1D"].count,3);
  assert.equal(row.periods["1W"].count,2);
  assert.ok(Math.abs(row.periods["1W"].value-10)<1e-9);
  assert.equal(row.periods["1M"].count,2);
  assert.ok(Math.abs(row.periods["1M"].value-5)<1e-9);
  const empty=summarizeSector({members:[d]},"KR");
  assert.deepEqual(empty.periods["1D"],{value:null,count:0});
});

test("the theme includes quantum-only names and overlaps are counted once in drilldowns",()=>{
  const select=(keys,region)=>stocksForSectors(catalog,catalog.sectors,new Set(keys),region).map(s=>s.id);
  assert.deepEqual(select([],"KR"),["A","B"]);
  assert.deepEqual(select(["quantum"],"KR"),["A","D"]);
  assert.deepEqual(select(["quantum"],"GL"),["C"]);
  assert.deepEqual(select(["data","quantum"],"ALL"),["A","B","C","D"]);
  assert.equal(catalog.byId.get("A"),a);
  a.q.p=130;
  assert.ok(Math.abs(summarizeSector(catalog.sectors[1],"KR").periods["1W"].value-30)<1e-9);
  a.q.p=120;
});

test("incomplete theme sources are identified independently by region",()=>{
  const missing=createSectorCatalog(primary,null,{overseas:{C:["quantum"]}},false).sectors.at(-1);
  assert.equal(summarizeSector(missing,"ALL").size,null);
  assert.equal(summarizeSector(missing,"KR").periods["1D"].value,null);
  assert.equal(summarizeSector(missing,"GL").size,1);
});

test("explicit quantum product descriptions retain overlapping technology memberships",()=>{
  const s={...a,desc:"QKD와 PQC를 지원하는 칩 개발"};
  const q={stocks:[s,{...b,desc:"광모듈 기술 이전"}],segments:primary.segments};
  const groups=createSectorCatalog(q,q,null,true).technologies;
  for (const key of ["qkd","pqc","chip"]) assert.deepEqual(groups.find(g=>g.id===key).members,[s]);
  assert.deepEqual(groups.find(g=>g.id==="optics").members,[q.stocks[1]]);
});
