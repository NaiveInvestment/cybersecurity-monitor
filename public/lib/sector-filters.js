import { mean } from "./calc.js";
import { PERIODS, periodReturn } from "./links.js";

// A company can have more than one technology explicitly named in its monitored product description.
const technologies = [
  ["pqc", "양자내성암호 (PQC)", /PQC|양자내성암호|ML-DSA/i],
  ["qkd", "양자키분배 (QKD)", /QKD|양자키분배/i],
  ["qrng", "양자난수 (QRNG)", /QRNG|양자난수/i],
  ["chip", "칩과 반도체", /칩|반도체|SoC|UICC/i],
  ["optics", "광부품과 전송장비", /단일광자|광간섭계|광모듈|광전송|송수신부|전송장비/],
];

export function createSectorCatalog(snapshot, quantum, links, quantumPage) {
  const primary = snapshot.stocks;
  const byId = new Map(primary.map(s => [s.id, s]));
  for (const stock of quantum?.stocks || []) if (!byId.has(stock.id)) byId.set(stock.id, stock);
  const all = [...byId.values()];
  const sectors = snapshot.segments.map(({id,label}) => ({id,label,members:primary.filter(s=>s.seg===id)}));
  if (quantumPage) {
    const groups = technologies.map(([id,label,pattern]) => ({id,label,members:primary.filter(s=>pattern.test(s.desc || ""))}));
    const classified = new Set(groups.flatMap(group=>group.members.map(s=>s.id)));
    groups.push({id:"applications",label:"기타 적용",members:primary.filter(s=>!classified.has(s.id))});
    return {primary,all,byId,sectors,technologies:groups.filter(group=>group.members.length)};
  }
  const quantumIds = new Set((quantum?.stocks || []).map(s=>s.id));
  for (const [id, groups] of Object.entries(links?.overseas || {})) if (groups.includes("quantum")) quantumIds.add(id);
  sectors.push({id:"quantum",label:"양자보안",members:all.filter(s=>quantumIds.has(s.id)),
    available:view => (view==="GL" || !!quantum) && (view==="KR" || !!links?.overseas)});
  return {primary,all,byId,sectors};
}

const inRegion = (stock, view) => view==="ALL" || stock.kind===view;
export function stocksForSectors(catalog, groups, selected, view) {
  if (!selected.size) return catalog.primary.filter(stock=>inRegion(stock,view));
  const ids=new Set();
  for (const group of groups) {
    if (selected.has(group.id) && (!group.available || group.available(view))) {
      for (const stock of group.members) ids.add(stock.id);
    }
  }
  return catalog.all.filter(stock=>ids.has(stock.id) && inRegion(stock,view));
}

export function summarizeSector(group, view) {
  const members=group.members.filter(stock=>inRegion(stock,view));
  const available=!group.available || group.available(view);
  const periods=Object.fromEntries(PERIODS.map(({id})=>{
    const valid=members.map(stock=>stock.q?.p>0 && Number.isFinite(stock.q.p) ? periodReturn(stock,id) : null).filter(Number.isFinite);
    return [id,{count:valid.length,value:available ? mean(valid) : null}];
  }));
  return {id:group.id,label:group.label,size:available ? members.length : null,periods};
}
