import { esc, fmtPct, signClass } from "../common.js";
import { PERIODS } from "./links.js";
import { summarizeSector } from "./sector-filters.js";

export const sectorSingleColumn = window.matchMedia("(max-width: 760px)");

export function drawSectorBoard(root, groups, catalog, state, quantumPage) {
  const baseLabel=quantumPage ? "양자보안 전체" : "일반 보안 전체";
  const base=summarizeSector({id:"",label:baseLabel,members:catalog.primary},state.view);
  const rows=groups.map(group=>summarizeSector(group,state.view));
  const order=state.sectorOrder;
  if (order) rows.sort((a,b)=>{
    const av=a.periods[order].value, bv=b.periods[order].value;
    return av===null ? Number(bv!==null) : bv===null ? -1 : bv-av;
  });
  rows.unshift(base);
  const makeRow = row => {
    const active=row.id ? state.segs.has(row.id) : !state.segs.size;
    const unavailable=row.size===null;
    const count=unavailable ? "미확인" : String(row.size);
    const cells=PERIODS.map(({id})=>{
      const {value,count:used}=row.periods[id];
      const coverage=unavailable ? "구성 자료 미확인" : used+"/"+row.size+"종목 집계";
      const partial=!unavailable && used<row.size ? '<small>'+used+'/'+row.size+'</small>' : "";
      return '<td data-return="'+id+'" class="'+signClass(value)+'" title="'+coverage+'">'+
        '<span>'+fmtPct(value,2)+'</span>'+partial+'</td>';
    }).join("");
    return '<tr data-sector-row="'+row.id+'" class="'+(active?'selected':'')+'"><th scope="row"><button type="button" data-seg="'+row.id+
      '" aria-pressed="'+active+'"'+(row.id && (unavailable || row.size===0)?' disabled':'')+'>'+esc(row.label)+'</button></th><td class="sector-n">'+count+'</td>'+cells+'</tr>';
  };
  const table=part=>'<table aria-label="분야별 동일가중 수익률"><colgroup><col class="name-col"><col class="size-col"><col span="3"></colgroup><thead><tr><th scope="col">분야</th><th scope="col" aria-label="구성 종목 수">종목 수</th>'+
    PERIODS.map(p=>'<th scope="col">'+p.id+'</th>').join("")+'</tr></thead><tbody>'+part.map(makeRow).join("")+'</tbody></table>';
  const split=sectorSingleColumn.matches ? rows.length : Math.ceil(rows.length/2);
  const markup=table(rows.slice(0,split))+(split<rows.length?table(rows.slice(split)):"");
  if (root._sectorMarkup!==markup) {
    const focused=root.contains(document.activeElement)?document.activeElement.dataset.seg:undefined;
    root.innerHTML=markup;
    root._sectorMarkup=markup;
    if (focused!==undefined) root.querySelector('[data-seg="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});
  }
}
