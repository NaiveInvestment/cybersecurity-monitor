import { esc, initTheme } from "./common.js";

try {
  if (!localStorage.getItem("csm-theme")) document.documentElement.dataset.theme = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
} catch { /* Keep the monitor default when storage is unavailable. */ }
initTheme();

const el = id => document.getElementById("sp-" + id);
const EOK = 1e8;
const total = (rows, key = "v") => rows.reduce((n, r) => n + (r[key] ?? 0), 0);
const uniq = xs => Array.from(new Set(xs.filter(Boolean)));
const num = (v, p = 0) => v == null ? "—" : v.toLocaleString("ko-KR", { minimumFractionDigits:p, maximumFractionDigits:p });
const amount = v => v == null ? "—" : v > 0 && v < 1e6 ? "<0.01" : num(v / EOK, Math.abs(v) < 1e9 ? 2 : Math.abs(v) < 1e10 ? 1 : 0);
const won = v => v == null ? "금액 미공개" : num(v) + "원";
const pct = (v,b) => b > 0 && v != null ? num(v/b*100,1) + "%" : "—";
const delta = (v,b) => b > 0 && v != null ? `<span class="${v>b?'pos':v<b?'neg':''}">${v>b?'+':''}${pct(v-b,b)}</span>` : "—";
const compare = (v,b) => b > 0 ? `<span class="${v>=b?'pos':'neg'}">${v>=b?'+':'−'}${amount(Math.abs(v-b))}억 원</span> (${delta(v,b)})` : "전년 비교 없음";
const link = (u,t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)} ↗</a>`;
const button = (action,key,label,selected=false) => `<button type="button" data-action="${action}" data-key="${esc(key)}" aria-pressed="${selected}">${esc(label)}</button>`;
const segments = (action,options,which) => `<div class="sp-tabs">${options.map(([k,t])=>button(action,k,t,k===which)).join("")}</div>`;
const select = (id,title,options,v) => `<label class="sp-pick">${title}<select id="sp-${id}" data-filter="${id}">${options.map(x=>{const [k,t]=Array.isArray(x)?x:[x,x];return `<option value="${esc(k)}"${k===v?' selected':''}>${esc(t)}</option>`;}).join("")}</select></label>`;
const groupBy = (rows,fn) => {
  const map = new Map();
  for (const r of rows) {
    const k = fn(r);
    if (!map.has(k)) map.set(k,[]);
    map.get(k).push(r);
  }
  return map;
};
const title = {plan:"전국 구매계획",b:"입찰공고",c:"계약",corp:"민간 공시"};
const privateGroup = r => ["반도체","제조","정보통신"].includes(r.g) ? r.g : "그 외";
const big = r => ["005930","000660"].includes(r.code);
const disclosure = y => "https://isds.kisa.or.kr/kr/publishExcelDownload.do?searchBgnDe="+(y+1);
let data;

// All three quantitative columns use the same records. Only the final indicative
// links are unweighted. Each private product is counted at most once per filing.

// The three snapshots use only the six comparable ICT equipment categories.
// A missing agency-year never counts as zero for a like-for-like comparison.
const cmpYears=[2025,2026,2027];
const cmpPeriods=[[1,2],[0,1],[0,2]];
const cmpLabels=["네트워크 보안장비","기타 정보보안제품","보안관리","단말 보안","암호 및 인증","정보 유출 방지"];
const cmpState={period:0,category:-1,side:1,open:new URLSearchParams(location.search).get("view")==="compare"};
const cmpAmt=v=>v==null?"—":num(v/EOK,Math.abs(v)<1e6&&v!==0?4:Math.abs(v)<EOK?2:1);
const cmpSigned=v=>(v>0?"+":v<0?"−":"")+cmpAmt(Math.abs(v));
const cmpTone=v=>v>0?"pos":v<0?"neg":"na";
function cmpRows(){
  const [a,b]=cmpPeriods[cmpState.period];
  const groups=data.early.filter(r=>r.year===2026);
  const rows=groups.map((r,i)=>{
    const values=cmpYears.map(y=>data.early.find(x=>x.year===y&&x.category===r.category).won);
    return {i,label:cmpLabels[i]||r.category,values,change:values[b]-values[a]};
  });
  const sums=cmpYears.map((_,i)=>rows.reduce((s,r)=>s+r.values[i],0));
  return {a,b,rows:rows.sort((x,y)=>y.change-x.change),sums};
}
function cmpOrganizations(a,b){
  const {category,side}=cmpState;
  const entries=[];
  for(const [name,series] of Object.entries(data.earlyOrgs)){
    const values=category===-1?cmpYears.map((_,i)=>{
      const known=series.map(row=>row[i]).filter(v=>v!=null);
      return known.length?known.reduce((s,x)=>s+x,0):null;
    }):series[category];
    if(values[a]==null||values[b]==null)continue;
    entries.push({name,values,change:values[b]-values[a]});
  }
  const listed=entries.filter(r=>side*r.change>0).sort((x,y)=>side*(y.change-x.change));
  const key=category===-1?"6개 품목 합계":cmpLabels[category];
  return `<div class="cy-org"><div class="cy-top">
    <h3>${key} <span>동일 기관 ${entries.length}곳, 보합 ${entries.filter(r=>r.change===0).length}곳</span></h3>
    <div class="cy-options">${[1,-1].map(v=>`<button type="button" data-side="${v}" aria-pressed="${v===side}">${v===1?"증가":"감소"} ${entries.filter(x=>x.change*v>0).length}곳</button>`).join("")}</div>
    </div>
    <div class="cy-orglist">${listed.slice(0,5).map(x=>`<div><b>${esc(x.name)}</b><span>${cmpAmt(x.values[a])} → ${cmpAmt(x.values[b])}</span><strong class="${cmpTone(x.change)}">${cmpSigned(x.change)}억 원</strong></div>`).join("")||'<p>이 조건에 해당하는 기관이 없습니다.</p>'}</div>
    <p>선택한 두 해에 기관명이 일치하는 곳 중 증감액 상위 5곳입니다. 한 해만 보이는 기관은 비교에서 제외합니다.</p>
  </div>`;
}
function compareRender(){
  const pane=el("compare");
  if(!data.earlyOrgs||!data.early.some(r=>r.year===2025)){pane.hidden=true;return;}
  const {open,period,category}=cmpState;
  const {a,b,rows,sums}=cmpRows();
  const high=Math.max(...rows.flatMap(r=>r.values));
  const peak=Math.max(...rows.map(r=>Math.abs(r.change)));
  const button=(i,label)=>`<button type="button" data-cat="${i}" aria-pressed="${category===i}">${label}</button>`;
  const bars=values=>values.map((v,j)=>`<span class="cy-yr${j===a||j===b?' cy-on':''}" title="${cmpYears[j]}년 ${won(v)}">${cmpAmt(v)}
    <svg viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="5" class="cy-track"/><rect width="${v/high*100}" height="5" fill="currentColor"/></svg></span>`).join("");
  const change=r=>`<span class="cy-move ${cmpTone(r.change)}"><svg aria-hidden="true" viewBox="0 0 200 16" preserveAspectRatio="none"><rect x="${100+Math.min(0,96*r.change/peak)}" y="3" width="${96*Math.abs(r.change)/peak}" height="10" rx="2" fill="currentColor"/><path d="M100 0V16" stroke="var(--muted)"/></svg><b>${cmpSigned(r.change)}</b>${delta(r.values[b],r.values[a])}</span>`;
  pane.innerHTML=`<button type="button" class="cy-strip" aria-expanded="${open}" aria-controls="cy-detail">
   <b>공공 보안장비 구매 예정액</b>
   <span class="cy-times">${sums.map((v,j)=>`<span><small>${cmpYears[j]}년</small> ${num(v/EOK)}억</span>`).join('<i>→</i>')}</span>
   <span class="cy-growth">2026 → 2027 ${delta(sums[2],sums[1])}</span>
   <span class="cy-cta">${open?"비교 접기 ▴":"품목별 증감 보기 ▾"}</span>
  </button>
  <div id="cy-detail" ${open?"":"hidden"}>${!open?"":`
    <div class="cy-top"><h2>${cmpYears[a]} → ${cmpYears[b]}년 <strong class="${cmpTone(sums[b]-sums[a])}">${cmpSigned(sums[b]-sums[a])}억 원</strong> ${delta(sums[b],sums[a])}</h2>
    <div class="cy-options" role="group" aria-label="비교 기간">${cmpPeriods.map(([l,h],i)=>`<button type="button" data-per="${i}" aria-pressed="${i===period}">${cmpYears[l]} → ${cmpYears[h]}</button>`).join("")}</div></div>
    <p class="cy-note">같은 장비 6개 품목의 구매 예정액을 비교합니다. 2027년은 잠정치입니다. 단위는 억 원입니다.</p>
    <div class="cy-matrix">
     <div class="cy-row cy-header"><span>품목</span>${cmpYears.map(y=>`<span>${y}년</span>`).join("")}<span class="cy-diff">증감액, 증감률</span></div>
     ${rows.map(r=>`<div class="cy-row${category===r.i?' cy-pick':''}">${button(r.i,r.label)}${bars(r.values)}${change(r)}</div>`).join("")}
    </div>
    <div class="cy-caption">${button(-1,"전체 품목")} <span>품목을 누르면 아래 기관 순위가 바뀝니다.</span></div>
    ${cmpOrganizations(a,b)}
    <p class="cy-src">KONAVI 공공SW 수요예보, ICT장비 예정 자료 ${cmpYears.map(y=>link(data.earlyLinks[y],String(y))).join("　")}</p>`}
  </div>`;
}
function setupCompare(){
  const pane=el("compare");
  compareRender();
  pane.addEventListener("click",e=>{
    const btn=e.target.closest("button");
    if(!btn)return;
    const {cat,side,per}=btn.dataset;
    if(btn.classList.contains("cy-strip"))cmpState.open=!cmpState.open;
    else if(per!=null)cmpState.period=Number(per);
    else if(side!=null)cmpState.side=Number(side);
    else if(cat!=null){
      cmpState.category=cmpState.category===Number(cat)?-1:Number(cat);
      const {rows}=cmpRows();
      cmpState.side=rows.find(r=>r.i===cmpState.category)?.change<0?-1:1;
    }else return;
    compareRender();
    const key=cat!=null?"cat":side!=null?"side":per!=null?"per":"";
    pane.querySelector(key?`[data-${key}="${btn.dataset[key]}"]`:".cy-strip")?.focus({preventScroll:true});
  });
}

const flowState = {view:"plan",year:2026,stage:0,pin:null};
const views = {plan:"공공 구매계획",money:"민간 투자액",mention:"민간 제품",contract:"서울 계약"};
const palette = ["blue","teal","purple","amber","slate","cyan","rose","mint"];
const flowGroup = ["관제와 진단","네트워크","인증과 데이터","단말과 웹","공통 및 기타"];
const families = [
  ["보안관제, SIEM",0,["보안관제","SIEM 및 SOAR","탐지 및 관제 일반"]],
  ["침해 대응, 진단",0,["침해 대응","취약점 진단","컨설팅 및 인증","보안컨설팅","교육 및 훈련"]],
  ["방화벽, VPN",1,["방화벽","VPN"]],
  ["NAC, 망연계",1,["NAC","망연계 및 분리"]],
  ["침입 방지 등",1,["침입 탐지 및 차단","DDoS 대응","네트워크 보안 일반"]],
  ["인증, 접근관리",2,["다중 인증","계정 및 접근관리","인증서 및 전자서명","인증 및 권한 일반"]],
  ["데이터 보호",2,["정보 유출 방지","문서 보안","DB 보호 및 암호화","개인정보 보호","데이터 보호 일반"]],
  ["단말, 서버 보호",3,["EDR 및 XDR","서버 보안","단말 보안","단말 및 서버 일반","백신 및 악성코드 대응"]],
  ["웹, 메일, 클라우드",3,["웹방화벽","웹 및 클라우드 일반","메일 및 웹 보안","클라우드 보안"]],
  ["유지관리",4,["유지관리","보안성지속서비스"]],
  ["장비, SW 등",4,["보안 장비 및 SW","기타 보안 일반","기타 정보보안서비스"]]
];
// Product names and brand examples follow the monitor's positions.json.
// Never attach the line's budget to a potential supplier.
const candidates = [
  ["이글루","SIEM, SOAR, 보안관제",["보안관제","SIEM 및 SOAR"]],
  ["싸이버원","보안관제, 취약점 진단",["보안관제","취약점 진단","컨설팅 및 인증","보안컨설팅"]],
  ["윈스테크넷","IPS, DDoS 방어, 관제",["보안관제","침입 탐지 및 차단","DDoS 대응"]],
  ["엑스게이트","방화벽, VPN",["방화벽","VPN"]],
  ["휴네시온","망연계, 일방향 전송",["망연계 및 분리"]],
  ["드림시큐리티","인증, 암호모듈",["인증서 및 전자서명","다중 인증","인증 및 권한 일반"]],
  ["파수AI","문서 보안, DRM",["문서 보안"]],
  ["케이사인","DB 암호화, 통합인증",["DB 보호 및 암호화","계정 및 접근관리"]],
  ["지니언스","NAC, EDR",["NAC","EDR 및 XDR"]],
  ["안랩","방화벽, 백신, EDR",["방화벽","백신 및 악성코드 대응","EDR 및 XDR"]],
  ["모니터랩","웹방화벽, 웹 접속 보안",["웹방화벽","메일 및 웹 보안"]]
];
const familyMap=new Map(families.flatMap(([title,g,items])=>items.map(p=>[p,[flowGroup[g],title]])));
const sectorList=["정보통신","제조","반도체","금융 및 보험","유통","건설","운수 및 물류","기타 업종"];
const sectorOf=r=>sectorList.includes(r.g)?r.g:"기타 업종";
const shortName=n=>n.normalize("NFKC").replace(/주식회사|\(\s*주\s*\)|\s+/g,"").replace(/^에스케이/,"SK").replace(/^엘지/,"LG").replace(/^케이티$/,"KT").replace("삼성에스디에스","삼성SDS");
function flowModel(d,view,y) {
  const privateView=view==="money"||view==="mention";
  const suggest=view==="plan"||view==="mention", count=view==="mention";
  const input=privateView?d.corp.filter(r=>r.y===y&&r.scope==="기업"):view==="contract"?d.orders.filter(r=>r.kind==="c"&&r.y===y):d.plans.filter(r=>r.y===y);
  const source=count?input.flatMap(r=>r.p.map(product=>({r,product,v:1}))):input.filter(r=>r.v!=null).map(r=>({r,product:r.p,v:r.v}));
  const heads=view==="money"?[["매출 규모","별도재무 기준"],["투자 업종","기업별 주업종"],["주요 기업","투자액 상위 8곳과 나머지"]]:
    [[privateView?"수요 업종":view==="contract"?"발주기관":"수요기관",privateView?"공시기업의 업종":view==="contract"?"서울계약마당 기준":"기관 유형별 사업 예산"],["보안 분야",count?"제품 언급 건수":"대표 품목 기준"],["제품과 서비스",count?"기업별 항목당 1건":"같은 기능의 품목을 합산"],suggest?["관련 상장사","점선은 공급사 예시"]:["계약 상대","대표사와 조달기관"]];
  const topCompanies=new Set(view==="money"?input.slice().sort(initialSort).slice(0,8).map(r=>r.id):[]);
  const byVendor=groupBy(input,r=>shortName(r.vendor||""));
  const topVendors=Array.from(byVendor).filter(([k])=>k&&!k.includes("조달청")).sort((a,b)=>total(b[1])-total(a[1])).slice(0,8).map(a=>a[0]);
  const bands=["1조 원 이상","3천억~1조 원 미만","3천억 원 미만","매출 미확인"];
  const clients=["공공기관","국가기관","지자체","교육기관","기타"];
  const seoul=["서울시 본청","사업소 등","자치구","투자출연기관"];
  const order=view==="money"?[bands,sectorList,Array.from(topCompanies).map(id=>shortName(input.find(r=>r.id===id).n)).concat("나머지 기업")]:
    [privateView?sectorList:view==="contract"?seoul:clients,flowGroup,families.map(a=>a[0]),suggest?candidates.map(a=>a[0]):[...topVendors,"조달기관","그 외 계약사"]];
  const all=source.map(({r,product,v},i)=>{
    let route;
    if(view==="money"){
      const band=!r.sales?3:r.sales>=1e12?0:r.sales>=3e11?1:2;
      route=[bands[band],sectorOf(r),topCompanies.has(r.id)?shortName(r.n):"나머지 기업"];
    }else{
      const family=familyMap.get(product);
      if(!family)throw Error("제품 분류 확인 "+product);
      const origin=privateView?sectorOf(r):view==="contract"?
        (r.g==="서울시(본청)"?seoul[0]:r.g==="투자출연기관"?seoul[3]:r.g.endsWith("구")?seoul[2]:seoul[1]):r.g;
      route=[origin,...family];
      if(!suggest){
        const name=shortName(r.vendor);
        route.push(name.includes("조달청")?"조달기관":topVendors.includes(name)?name:"그 외 계약사");
      }
    }
    return {i,r,product,v,route,related:suggest?candidates.filter(a=>a[2].includes(product)).map(a=>a[0]):[]};
  });
  const columns=order.map((labels,j)=>labels.map((label,k)=>{
    const virtual=suggest&&j===3;
    const records=all.filter(row=>virtual?row.related.includes(label):row.route[j]===label);
    let tone=j===0?"origin":palette[k%palette.length];
    if(j===2&&view!=="money")tone=palette[families[k][1]];
    if(j===2&&view==="money")tone=label==="나머지 기업"?"slate":palette[sectorList.indexOf(records[0]?.route[1])];
    if(j===3)tone=virtual?palette[flowGroup.indexOf(records[0]?.route[1])]:"origin";
    return {id:j+"-"+k,label,records,tone,v:virtual?null:total(records),sub:virtual?candidates[k][1]:"",virtual};
  }).filter(node=>node.records.length));
  const nodes=columns.flat();
  const peak=Math.max(...nodes.map(n=>n.v||0),1);
  const height=Math.max(...columns.map(c=>c.length))>10?506:468;
  for(const col of columns)col.forEach((n,i)=>{n.y=height*(i+.5)/col.length;n.h=(n.v||0)/peak*34;n.inY=n.outY=n.y-n.h/2;});
  const edges=columns.slice(0,-1).map((col,j)=>col.flatMap(a=>columns[j+1].flatMap(b=>{
    const records=a.records.filter(r=>b.virtual?r.related.includes(b.label):r.route[j+1]===b.label);
    if(!records.length)return [];
    const v=b.virtual?null:total(records),w=b.virtual?1.8:v/peak*34;
    const y1=b.virtual?a.y:a.outY+w/2,y2=b.virtual?b.y:b.inY+w/2;
    if(!b.virtual){a.outY+=w;b.inY+=w;}
    return [{a,b,v,w,y1,y2,records,tone:j===0?b.tone:a.tone}];
  })));
  return {view,y,count,heads,all,columns,edges,nodes,height,sum:total(all),suggest,privateView};
}

let activeFlow,flowSlice=null;
const flowMoney=v=>v>0&&v<1e6?"100만 원 미만":amount(v)+"억 원";
const flowValue=v=>activeFlow.count?num(v)+"건":flowMoney(v);
function flowNode(n){
  const value=n.virtual?n.sub:flowValue(n.v);
  return `<button type="button" data-fnode="${n.id}" aria-pressed="false" class="fl-node fl-${n.tone}${n.virtual?' fl-peer':''}" title="${esc(n.label+'  '+(n.virtual||activeFlow.count?value:won(n.v)))}"><b>${esc(n.label)}</b><span>${esc(value)}</span></button>`;
}
function flowEdges(j){
  return `<svg viewBox="0 0 120 ${activeFlow.height}" preserveAspectRatio="none" class="fl-paths fl-gap-${j}" aria-hidden="true">${activeFlow.edges[j].map((e,i)=>{
    const t=e.a.label+" → "+e.b.label+"  "+(e.b.virtual?"제품 예시":flowValue(e.v));
    return `<path class="fl-edge fl-${e.tone}${e.b.virtual?' fl-dotted':''}" data-seg="${j}-${i}" d="M0 ${e.y1} C50 ${e.y1} 70 ${e.y2} 120 ${e.y2}" fill="none" stroke="currentColor" stroke-width="${Math.max(.75,e.w)}"><title>${esc(t)}</title></path>`;
  }).join("")}</svg>`;
}
function flowRender(){
  const {view,year,stage}=flowState;
  const m=activeFlow=flowModel(data,view,year);
  const periods=view==="plan"?[2023,2024,2025,2026,2027]:view==="contract"?[2026]:[2023,2024,2025];
  const groups=new Set(m.all.map(a=>a.r.n)).size;
  const national=view==="plan"&&data.annual.find(r=>r.y===year);
  const description=view==="plan"?`${num(groups)}개 기관, ${num(m.all.length)}개 사업${national?"   /   전국 확정액 "+flowMoney(national.prod+national.service)+"은 별도 집계":"   /   잠정 자료, 예정 조사 기준"}`:
    view==="money"?`투자액을 공개한 민간 기업 ${num(groups)}곳`:view==="contract"?`서울계약마당 ${m.all.length}건 표본`:`투자 항목을 분류한 민간 기업 ${groups}곳`;
  const caption=view==="plan"?"공공 구매계획 상세":view==="money"?"기업의 보안 투자":view==="contract"?"서울시 계약":"공시에 나온 제품";
  const hint=m.suggest?"점선은 제품 기준으로 연결한 기업 예시입니다. 수주 여부는 미확인입니다.":view==="contract"?"계약서상 대표사 기준입니다. 조달기관과 제조사는 다를 수 있습니다.":"매출은 확인 가능한 상장사의 별도재무 기준입니다. 매출이 확인되지 않은 기업도 투자액에 포함합니다.";
  const meta=view==="plan"?"복합 사업에는 다른 비용이 포함될 수 있습니다. 2025년부터 상세 집계 범위가 달라졌습니다.":view==="mention"?"한 기업이 여러 제품을 언급할 수 있습니다.":"";
  const pane=el("flow");
  pane.innerHTML=`<div class="fl-controls">
    <div class="fl-switch" role="group" aria-label="보안 지출 흐름 보기">${Object.entries(views).map(([k,t])=>`<button type="button" data-flow="${k}" aria-pressed="${k===view}">${t}</button>`).join("")}</div>
    <div class="fl-years" role="group" aria-label="흐름 연도">${periods.map(y=>`<button type="button" data-fyear="${y}" aria-pressed="${year===y}">${y}${y===2027?" 예정":view==="contract"?" 회계연도":""}</button>`).join("")}</div>
  </div>
  <div class="fl-summary"><h2>${year}년 ${caption} <strong>${flowValue(m.sum)}</strong></h2><span>${description}</span></div>
  <div class="fl-pager" aria-label="연결 단계">${m.heads.slice(0,-1).map((h,j)=>`<button type="button" data-fstage="${j}" aria-pressed="${stage===j}">${h[0]} → ${m.heads[j+1][0]}</button>`).join("")}</div>
  <div class="fl-figure fl-${m.columns.length}cols fl-step-${stage}${m.height>480?' fl-tall':''}" role="group" aria-label="${caption} 흐름도">
  ${m.columns.map((col,j)=>`<section class="fl-col fl-col-${j}"><div class="fl-head"><h3>${m.heads[j][0]}</h3><small>${m.heads[j][1]}</small></div><div class="fl-stack">${col.map(flowNode).join("")}</div></section>${j<m.edges.length?flowEdges(j):""}`).join("")}
  </div>
  <div class="fl-bottom"><div class="fl-selection" aria-live="polite" id="sp-flow-msg"></div><button type="button" data-fclear hidden>선택 해제</button><button type="button" data-fopen>상세 내역 보기 ↓</button></div>
  <div class="fl-key"><span><i></i> 실선이 굵을수록 ${m.count?"제품 언급이 많습니다":"금액이 큽니다"}.</span>${m.suggest?'<span><i class="fl-key-dot"></i> '+hint+'</span>':hint} ${meta}</div>`;
  flowFocus(flowState.pin);
}
function chosenFlow(id){
  if(!id)return null;
  if(id.startsWith("edge")){
    const [i,j]=id.slice(4).split("-").map(Number);
    const e=activeFlow.edges[i][j];
    return {label:e.a.label+" → "+e.b.label,records:e.records,v:e.v,virtual:e.b.virtual};
  }
  return activeFlow.nodes.find(n=>n.id===id);
}
function flowFocus(id){
  const pane=el("flow"),m=activeFlow,target=chosenFlow(id);
  const picked=new Set(target?.records);
  const highlighted=rec=>!target||rec.some(r=>picked.has(r));
  pane.querySelectorAll("[data-fnode]").forEach(b=>{
    const n=chosenFlow(b.dataset.fnode);
    b.classList.toggle("fl-faint",!highlighted(n.records)||(!!target?.virtual&&n.virtual&&!target.label.endsWith(n.label)));
    b.classList.toggle("fl-hot",target===n);
    b.setAttribute("aria-pressed",String(b.dataset.fnode===flowState.pin));
  });
  pane.querySelectorAll("path[data-seg]").forEach(path=>{
    const [i,j]=path.dataset.seg.split("-").map(Number);
    const e=m.edges[i][j];
    const related=highlighted(e.records)&&(!target?.virtual||!e.b.virtual||target.label.endsWith(e.b.label));
    path.classList.toggle("fl-faint",!related);
    path.classList.toggle("fl-hot",!!target&&related);
  });
  let msg="항목을 선택하면 연결된 경로와 세부 내역을 볼 수 있습니다.";
  if(target){
    const qty=new Set(target.records.map(a=>a.r)).size;
    const what=m.privateView?"곳":"건";
    msg=target.label+"   "+(target.virtual?"관련 품목이 있는 "+num(qty)+what+"  /  실제 공급 여부 미확인":flowValue(target.v)+"  /  전체의 "+pct(target.v,m.sum)+"  /  "+num(qty)+what);
  }
  el("flow-msg").textContent=msg;
  pane.querySelector("[data-fclear]").hidden=!flowState.pin;
  pane.querySelector("[data-fopen]").textContent=flowState.pin?"선택 내역 보기 ↓":"전체 내역 보기 ↓";
}
function flowOpen(){
  const m=activeFlow,target=chosenFlow(flowState.pin);
  resetCuts();
  state.mode=m.privateView?"corp":m.view==="plan"?"plan":"c";
  state.year=m.y;
  if(m.privateView)Object.assign(state,{scope:"기업",size:"",exclude:false});
  if(target||m.privateView)flowSlice={label:target?.label||views[m.view],records:new Set((target?.records||m.all).map(row=>row.r)),counts:m.count||target?.virtual};
  render();
  el("explore").scrollIntoView({block:"start"});
}
function setupFlow(){
  const pane=el("flow");
  flowRender();
  const pick=t=>t.closest("[data-fnode]")?.dataset.fnode||(t.closest("[data-seg]")?"edge"+t.closest("[data-seg]").dataset.seg:null);
  pane.addEventListener("click",ev=>{
    const action=ev.target.closest("button")?.dataset;
    const id=pick(ev.target);
    if(id||action?.fclear!=null){
      flowState.pin=flowState.pin===id?null:id;flowFocus(flowState.pin);return;
    }
    if(!action)return;
    if(action.fopen!=null){flowOpen();return;}
    if(action.fstage!=null){
      flowState.stage=Number(action.fstage);
      flowRender();return;
    }
    if(action.flow){
      if(action.flow===flowState.view)return;
      flowState.view=action.flow;
      flowState.stage=0;
      flowState.year=action.flow==="plan"||action.flow==="contract"?2026:2025;
    }else if(action.fyear)flowState.year=Number(action.fyear);
    else return;
    flowState.pin=null;flowRender();
  });
  pane.addEventListener("pointerover",ev=>{if(ev.pointerType==="mouse"&&!flowState.pin)flowFocus(pick(ev.target));});
  pane.addEventListener("pointerleave",()=>flowFocus(flowState.pin));
  pane.addEventListener("focusin",ev=>{if(!flowState.pin)flowFocus(pick(ev.target));});
  pane.addEventListener("focusout",()=>flowFocus(flowState.pin));
  pane.addEventListener("keydown",ev=>{if(ev.key==="Escape"){flowState.pin=null;flowFocus(null);}});
}

const state = {mode:"plan",year:2026,scope:"기업",size:"",exclude:false,group:"",field:"",p:"",kind:"",q:"",sort:"금액순",page:0,org:"",rank:"규모"};
const isCorp = () => state.mode==="corp";
const isPlan = () => state.mode==="plan";
const isOrder = () => !isCorp() && !isPlan();
function companies(y) {
  return data.corp.filter(r=>r.y===y && (state.scope==="전체" || r.scope===state.scope) && (!state.exclude || !big(r)) &&
    (!state.size || (state.size==="미확인" ? !r.sales : r.sales>0 && (state.size==="3천억 미만" ? r.sales<3000*EOK : r.sales>=3000*EOK))));
}
function cohort(y) {
  const a=companies(y).filter(r=>r.v!=null), b=companies(y-1).filter(r=>r.v!=null);
  const now=new Set(a.map(r=>r.id)), last=new Set(b.map(r=>r.id));
  const same=a.filter(r=>last.has(r.id)), old=b.filter(r=>now.has(r.id));
  return {a,b,same,old,enter:a.filter(r=>!last.has(r.id)),leave:b.filter(r=>!now.has(r.id))};
}
function metric(v,b,y,caption) {
  return `<div class="sp-headline"><strong>${amount(v)}<small>억 원</small></strong><div><b>${compare(v,b)}</b><small>${y}년 ${caption}</small></div></div>`;
}
function columns(points,labels,mode) {
  const max=Math.max(...points.map(d=>d.total),1);
  return `<div class="sp-columns">${points.map(d=>{
    let base=150;
    const parts=d.parts.map((v,i)=>{
      const h=v*142/max;
      base-=h;
      return `<rect x="12" y="${base}" width="76" height="${h}" class="tone${i}"/>`;
    }).join("");
    const desc=d.parts.map((v,i)=>labels[i]+" "+amount(v)+"억 원").join(", ");
    return `<button type="button" class="sp-column" data-action="${mode}" data-key="${d.y}" title="${esc(desc)}" aria-label="${d.y}년 ${amount(d.total)}억 원, ${esc(desc)} 상세"><b>${amount(d.total)}</b>
      <svg viewBox="0 ${base} 100 ${150-base||1}" height="${Math.max(0,(150-base)*149/150)}" preserveAspectRatio="none" aria-hidden="true">${parts}</svg>
      <span>${d.y}</span><small>${d.prev?delta(d.total,d.prev):"기준연도"}</small></button>`;
  }).join("")}</div>
  <div class="sp-legend">${labels.map((l,i)=>`<span><i class="tone${i}"></i>${l} <b>${pct(points.at(-1).parts[i],points.at(-1).total)}</b></span>`).join("")}</div>`;
}
function overview() {
  const pub=data.annual.map(r=>({y:r.y,total:r.prod+r.service,parts:[r.prod,r.service]}));
  const labels=["반도체","제조","정보통신","그 외"];
  const priv=[2023,2024,2025].map(y=>{
    const rows=companies(y);
    return {y,total:total(rows),parts:labels.map(l=>total(rows.filter(r=>privateGroup(r)===l)))};
  });
  for(const xs of [pub,priv]) xs.forEach((p,i)=>p.prev=xs[i-1]?.total);
  const {same,old,a,enter,leave}=cohort(2025);
  const p=pub.at(-1),c=priv.at(-1);
  const early=y=>total(data.early.filter(r=>r.year===y),"won");
  const label=state.scope==="기업" ? "민간 기업" : "전체 공시기관";
  el("meta").innerHTML=`${data.asOf.replaceAll("-",".")} 기준 <span>단위 억 원</span>`;
  el("overview").innerHTML=`<div class="sp-hero">
  <section class="sp-pane sp-public"><div class="sp-between"><h2>공공 <span>확정 구매계획</span></h2>${button("plan",2026,"기관별 보기 ↘")}</div>
   ${metric(p.total,p.prev,p.y,"전년 대비")}
   ${columns(pub,["보안 제품","보안 서비스"],"plan")}
   <div class="sp-notes">
     <p><b>서비스</b> ${amount(p.parts[1])}억 원 (${delta(p.parts[1],pub.at(-2).parts[1])})<span>제품 ${amount(p.parts[0])}억 원 (${delta(p.parts[0],pub.at(-2).parts[0])})</span></p>
     <p>물리보안 제외. 계획과 실제 계약액은 따로 집계합니다.</p>
   </div>
  </section>
  <section class="sp-pane sp-private"><div class="sp-between"><h2>${label} <span>정보보호 투자액</span></h2>${button("corp",2025,"기업별 보기 ↘")}</div>
   ${metric(c.total,c.prev,c.y,num(a.length)+"곳 기준")}
   ${columns(priv,["반도체","기타 제조","정보통신","그 외"],"corp")}
   <div class="sp-notes">
    <p><b>동일 ${num(same.length)}곳</b> ${compare(total(same),total(old))} <span>IT 투자 대비 ${pct(c.total,total(a,"it"))}</span></p>
    <p>${state.scope==="기업"?"공공기관, 학교, 병원 제외":"공공, 학교 및 병원 포함"}${state.size?" / 매출 "+state.size:""}${state.exclude?" / 반도체 2사 제외":""}. 인건비가 포함될 수 있습니다.</p>
   </div>
  </section></div>
  <div class="sp-strip">
   <button type="button" data-action="plan" data-key="2027"><b>2027년 공공 보안장비 예정액</b> ${amount(early(2027))}억 원 ${delta(early(2027),early(2026))} <small>6개 품목, 전년 예정액 대비 ↘</small></button>
   <div><b>2025년 국내 보안시장 추정</b> ${num(data.market.usd*data.market.fx/1e12,2)}조 원 <small>외부 시장조사 기준</small></div>
  </div>
  <details class="sp-reconcile"><summary>민간 공시 합계는 왜 늘었나 <span>동일 기업 증감과 공시 대상 변화</span></summary>
  <p>2024년과 2025년 모두 투자액을 확인한 ${same.length}곳의 증감은 ${compare(total(same),total(old))}입니다. 2025년에만 금액이 있는 ${enter.length}곳은 ${amount(total(enter))}억 원, 2024년에만 있는 ${leave.length}곳은 ${amount(total(leave))}억 원입니다. 같은 이름으로 연결하지 못한 기업과 매출 구간이 바뀐 기업도 한쪽에만 잡힐 수 있습니다.</p>
  <p>2027년부터 유가증권시장과 코스닥 상장사의 매출 3천억 원 요건이 사라집니다. 기업인수목적회사는 제외되고 소기업은 2029년부터 적용됩니다. ${link("https://www.korea.kr/multi/visualNewsView.do?newsId=148976536","제도 변경")}</p></details>`;
}

function sourceSet(y) {
  if (flowSlice) return unfiltered(y).filter(r=>flowSlice.records.has(r));
  return unfiltered(y);
}
function unfiltered(y) {
  if (isCorp()) return companies(y);
  if (isPlan()) return data.plans.filter(r=>r.y===y && (!state.kind || r.kind===state.kind));
  return data.orders.filter(r=>r.y===y && r.kind===state.mode);
}
function match(r) {
  if (state.group && r.g!==state.group) return false;
  if (state.org && r.n!==state.org) return false;
  if (!isCorp()) return (!state.field || r.f===state.field) && (!state.p || state.p===r.p);
  return (!state.field || r.p.some(p=>data.fields[p]===state.field)) && (!state.p || r.p.includes(state.p));
}
const searchKey = s => String(s).toLowerCase().replaceAll(/\s+/g,"").replaceAll("에스케이","sk");
function queried(r) {
  return !state.q || searchKey([r.n,r.code,r.t,r.p,r.f,r.vendor,r.seg,r.raw].join(" ")).includes(searchKey(state.q));
}
const initialSort = (a,b) => (b.v ?? -1)-(a.v ?? -1);
function ranked(name, rows, key, label, unit, high=6, before=null) {
  const summary=arr=>new Map(Array.from(groupBy(arr,r=>r[key]),([k,v])=>[k,unit==="곳"?v.length:total(v)]));
  const prior=summary(before||[]);
  const vals=Array.from(summary(rows));
  const max=Math.max(1,...vals.map(pair=>pair[1]));
  const active=state[name];
  const change=([k,v])=>prior.has(k)?v-prior.get(k):-Infinity;
  vals.sort((a,b)=>before&&state.rank==="증가" ? change(b)-change(a)||b[1]-a[1]:b[1]-a[1]);
  const top=vals.slice(0,high);
  if(active && !top.some(([k])=>k===active))top.push(vals.find(([k])=>k===active)??[active,0]);
  return `<div class="sp-ranking"><div class="sp-between"><h3>${label}</h3><small>${active?button(name,"","선택 해제 ×"):unit+(before?" / 전년 대비":"")}</small></div>
   ${top.map(([k,v])=>`<button type="button" class="sp-rank${before?' with-prev':''}" aria-pressed="${active===k}" data-action="${name}" data-key="${esc(k)}" title="${esc(k)}${prior.has(k)?' / 전년 '+(unit==='곳'?num(prior.get(k)):amount(prior.get(k)))+unit:''}"><span>${esc(k)}</span><svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect width="${100*v/max}" height="10"/></svg><b>${unit==="곳"?num(v):amount(v)}</b>${before?`<small>${delta(v,prior.get(k))}</small>`:""}</button>`).join("") || '<p class="sp-help">해당하는 내역이 없습니다.</p>'}
  </div>`;
}
function scopeNote(rows) {
  if(isCorp()){
    const valid=rows.filter(r=>r.v!=null);
    const hasTag=rows.filter(r=>r.p.length);
    return `투자액 공개 <b>${valid.length}곳</b> 합계 <b>${amount(total(valid))}억 원</b>. 주요 투자 항목을 분류한 ${hasTag.length}곳에서 제품별 언급 수를 셉니다. 한 기업이 여러 제품을 언급할 수 있습니다.`;
  }
  if(isPlan())return `${state.year===2027?"2027년 예정":"확정"} 조사에서 식별한 <b>${num(uniq(rows.map(r=>r.n)).length)}개 기관</b>의 사업입니다. 복합 사업에는 다른 비용이 포함될 수 있습니다. 연간 총액은 별도 공식 통계 기준입니다.`;
  return `서울계약마당 ${state.year} 회계연도 검색 표본입니다. ${state.mode==="c"?"계약금액은 계약 체결 기준이며 지급액과 다릅니다. 전년도에 체결된 계약도 있습니다.":"공고일 기준의 입찰 금액으로, 취소와 재공고 중복을 제외했습니다."}`;
}
function resetCuts(){
  flowSlice=null;
  Object.assign(state,{q:"",p:"",field:"",group:"",kind:"",org:"",rank:"규모",page:0,sort:"금액순"});
}
function detail() {
  const years=isCorp()?[2025,2024,2023]:isPlan()?[2026,2027,2025,2024,2023]:uniq(data.orders.map(r=>r.y)).sort().reverse();
  const options=years.map(y=>[y,y+(isPlan()?(y===2027?" 예정":" 확정"):isCorp()?"년 투자":" 회계연도")]);
  const all=sourceSet(state.year);
  const sel=(k,l,os)=>select(k,l,[["","전체"],...os],state[k]);
  const group=uniq(all.map(r=>r.g)).sort();
  const sets=all.filter(r=>!state.group||r.g===state.group);
  const fields=uniq(isCorp()?sets.flatMap(r=>r.p.map(p=>data.fields[p])):sets.map(r=>r.f)).sort();
  const products=uniq(isCorp()?sets.flatMap(r=>r.p.filter(p=>!state.field||data.fields[p]===state.field)):sets.filter(r=>!state.field||state.field===r.f).map(r=>r.p)).sort();
  const matched=sets.filter(match);
  const pc=isCorp();
  const productSet=set=>pc ? set.flatMap(r=>r.p.filter(p=>!state.field||data.fields[p]===state.field).map(p=>({p}))) : set.filter(r=>!state.field||r.f===state.field);
  const prodRows=productSet(sets);
  const prior=!flowSlice&&((pc&&state.year>2023)||(isPlan()&&[2024,2026].includes(state.year)))?sourceSet(state.year-1):null;
  const priorSet=prior?.filter(r=>!state.group||r.g===state.group);
  const sortBar=prior?segments("rank",[["규모","규모순"],["증가",pc?"증가폭순":"증가액순"]],state.rank):"";
  const description=pc?"기업별 투자액, 제품별 공시":isPlan()?"기관별 예산, 제품별 구매계획":"서울시 "+(state.mode==="c"?"계약 내역":"입찰 내역");
  el("explore").innerHTML=`<div class="sp-between sp-switch"><h2>${description}</h2>
  ${segments("mode",[["plan","공공 계획"],["b","서울 발주"],["c","서울 계약"],["corp","민간 기업"]],state.mode)}</div>
  ${flowSlice?`<div class="fl-filter">흐름도 선택 <b>${esc(flowSlice.label)}</b> ${flowSlice.counts?" / 품목 관련 내역이며 표시 금액은 기업 또는 사업 전체 기준입니다.":""} ${button("reset","","전체 보기 ×")}</div>`:""}
  <div class="sp-controls">
    ${select("year","기준연도",options,state.year)}
    ${pc?select("scope","공시 범위",[["기업","민간 기업"],["전체","전체 공시기관"]],state.scope)+sel("size","별도 매출",["3천억 미만","3천억 이상","미확인"]):isPlan()?sel("kind","구매 유형",["장비","SW","구축 및 운영"]):""}
    ${sel("group",pc?"업종":"기관 유형",group)}
    ${sel("field","보안 분야",fields)}
    ${sel("p","세부 제품",products)}
    ${pc?`<label class="sp-check"><input type="checkbox" id="sp-exclude" ${state.exclude?"checked":""}>삼성전자, SK하이닉스 제외</label>`:""}
    ${button("reset","","초기화")}
  </div>
  <p class="sp-help">${scopeNote(sets)}</p>
  ${isPlan()?publicBreakdown():""}
  <div class="sp-between sp-rankline"><small>${prior?(pc?"공시 대상 변화를 포함한 업종 합계와 제품 언급 수 증감":"같은 기준으로 분류한 세부 사업 표본의 전년 대비 증감"):"선택한 항목의 금액순"}</small>${sortBar}</div><div class="sp-board">
    ${ranked("group",all,"g",pc?"업종별 투자액":"기관 유형별 "+(isPlan()?"사업 예산":state.mode==="b"?"공고액" :"계약액"),"억 원",6,prior)}
    ${ranked("p",prodRows,"p",pc?"주요 투자 항목에 언급한 기업":"세부 제품 및 서비스",pc?"곳":"억 원",6,priorSet?productSet(priorSet):null)}
  </div>
  ${!pc?`<details class="sp-org" ${state.org?"open":""}><summary>기관별 합계와 순위 보기</summary>${ranked("org",sets.filter(r=>match({...r,n:state.org||r.n})),"n","기관 및 부서별 상위 10곳","억 원",10,priorSet?.filter(r=>match({...r,n:state.org||r.n})))}</details>`:""}<div class="sp-listhead"><h3>${pc?"기업별 공시":isPlan()?"기관별 사업":"발주기관별 "+title[state.mode]}</h3>
   <input type="search" id="sp-search" aria-label="이름 및 항목 검색" placeholder="${pc?'기업명, 종목코드, 제품 검색':'기관, 사업, 업체 검색'}" value="${esc(state.q)}">
   ${select("sort","정렬",pc?["금액순","증가액순","증가율순","이름순"]:isOrder()?["금액순","최신순","이름순"]:["금액순","이름순"],state.sort)}</div>
  <div id="sp-list"></div>`;
  list(matched);
}
function publicBreakdown() {
  if(state.year===2027){
    const a=data.early.filter(d=>d.year===2027);
    return `<details class="sp-break" open><summary>보안장비 6개 품목의 2026년과 2027년 예정액 비교</summary><div class="sp-split">${a.map(d=>{const b=data.early.find(r=>r.year===2026&&r.category===d.category);return `<div><span>${esc(d.category)}</span><b>${amount(b.won)} → ${amount(d.won)}억 원 ${delta(d.won,b.won)}</b></div>`;}).join("")}</div></details>`;
  }
  if(state.year!==2026)return "";
  return `<details class="sp-break"><summary>2026년 전국 확정액 8,720.67억 원의 세부 구성 보기</summary><div class="sp-split">${[["정보보안 서비스",0,7],["정보보안 제품",7,13]].map(([k,s,e])=>`<section><h3>${k}</h3>${Object.entries(data.split).slice(s,e).map(([p,v])=>`<div><span>${p}</span><b>${num(v/100,2)}억 원</b></div>`).join("")}</section>`).join("")}</div><p class="sp-help">전국 집계에는 위 필터를 적용하지 않습니다. 출처는 한국인공지능소프트웨어산업협회 수요예보 86~89쪽입니다.</p></details>`;
}
function ref(r){
  if(isCorp())return link(disclosure(r.y), (r.y+1)+"년 공시 엑셀");
  if(isPlan())return link(data.links[r.y], r.y+"년 "+r.kind+" "+r.ref+(r.y===2025||r.y===2027?"번":"행"));
  const params=new URLSearchParams({ps_selectForm:1,ps1_fisYear:r.y,ps1_selectSearch:1,ps1_searchTxt:data.terms[r.ref],ps_recordCountPerPage:100,ps_currentPageNo:1});
  return link("https://contract.seoul.go.kr/new1/views/"+(r.kind==="c"?"contractInfo":"pubBidInfo")+".do?"+params,"서울계약마당");
}
function list(rows=sourceSet(state.year).filter(match)){
  const pc=isCorp(), order=isOrder();
  const prev=new Map(pc?companies(state.year-1).map(r=>[r.id,r.v]):[]);
  const diff = r=>prev.get(r.id)!=null&&r.v!=null ? r.v-prev.get(r.id):-Infinity;
  const rate = r=>prev.get(r.id)>0 ? diff(r)/prev.get(r.id):-Infinity;
  const sorted=rows.filter(queried).sort((a,b)=> {
    if(state.sort==="이름순")return a.n.localeCompare(b.n,"ko");
    if(state.sort==="증가액순")return diff(b)-diff(a)||initialSort(a,b);
    if(state.sort==="증가율순")return rate(b)-rate(a)||initialSort(a,b);
    if(state.sort==="최신순")return b.date.localeCompare(a.date)||initialSort(a,b);
    return initialSort(a,b);
  });
  const pages=Math.ceil(sorted.length/10), offset=state.page*10;
  const page=sorted.slice(offset,offset+10);
  const hdr=pc?["기업 / 업종","투자액","전년 대비","IT 대비","주요 투자 항목"]:["기관 / 분야",isPlan()?"사업 예산":state.mode==="b"?"공고액":"계약액",order?(state.mode==="b"?"공고일":"계약일"):"유형",order?"대표사":"발주 여부","사업명"];
  if(state.mode==="b")hdr[3]="구분";
  const count=sorted.filter(r=>r.v!=null).length;
  const orgs=uniq(sorted.map(r=>r.n));
  const text=pc?`${num(sorted.length)}곳 중 금액 공개 ${count}곳  /  기업 총투자액 ${amount(total(sorted))}억 원${state.p||state.field?" (제품별 금액 미공개)":""}`:`${num(orgs.length)}개 기관  /  ${num(sorted.length)}건  /  선택한 사업의 ${hdr[1]} 합계 ${amount(total(sorted))}억 원`;
  el("list").innerHTML=`<div class="sp-result" aria-live="polite">${esc(text)} ${state.org?button("org","","기관 선택 해제 ×"):""}</div>
    ${page.length?`<div class="sp-scroll"><table><thead><tr>${hdr.map(h=>`<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>
    ${page.map((r,i)=>{
      const prior=pc?prev.get(r.id):null;
      const tail=pc?r.p.join(", ")||r.t||"항목 미기재":r.t;
      return `<tr><td><button type="button" data-action="row" aria-expanded="false" aria-controls="more-${i}">${esc(r.n)}</button><small>${esc(pc?r.g+(r.code?" "+r.code:""):r.p)}</small></td>
      <td title="${won(r.v)}">${amount(r.v)}</td>
      <td>${pc?delta(r.v,prior):order?esc(r.date):esc(r.kind)}</td>
      <td>${pc?pct(r.v,r.it):esc(order?r.vendor||r.g:r.issued||"미표기")}</td>
      <td>${esc(tail.length>65?tail.slice(0,65)+"…":tail)}</td></tr>
      <tr class="sp-extra" id="more-${i}" hidden><td colspan="5"><div>
      <b>${esc(r.n)}  /  ${won(r.v)}</b><p>${esc(r.t||"주요 투자 항목 미기재")}</p>
      ${pc?`<p>${esc(r.seg)} / ${esc(r.mode)} 공시 / 별도 매출 ${r.sales?amount(r.sales)+"억 원":"미확인"} / IT 투자 ${r.it?amount(r.it)+"억 원":"미공개"}</p><p>${data.corp.filter(d=>d.id===r.id).map(d=>d.y+"년 "+(d.v==null?"미공개":amount(d.v)+"억 원")).join(" → ")}</p>`:`<p>${esc([r.g,r.f,r.p,r.raw,r.vendor,r.date].filter(Boolean).join(" / "))} ${r.factor<1?"(사업비의 "+pct(r.factor,1)+" 반영)":""}</p>${button("org",r.n,"이 기관만 보기") }`}
      ${ref(r)}</div></td></tr>`;
    }).join("")}</tbody></table></div>`:"<p class='sp-empty'>검색 결과가 없습니다. 검색어나 필터를 변경하세요.</p>"}
    <div class="sp-pager"><small>이름을 누르면 연도별 금액 또는 원자료를 볼 수 있습니다.</small><div>
    <button type="button" data-action="prev" ${!state.page?"disabled":""}>이전</button> ${pages?state.page+1:0} / ${pages} <button type="button" data-action="next" ${state.page+1>=pages?"disabled":""}>다음</button></div></div>`;
}

function sources(){
  el("sources").innerHTML=`<p>공공  ${link("https://www.kisa.or.kr/1040802","KISA 구매수요")}  ${link(data.links[2026],"확정 수요예보")}  ${link(data.links[2027],"KONAVI")}  ${link("https://contract.seoul.go.kr/","서울계약마당")} <span>민간  ${link("https://isds.kisa.or.kr/kr/publish/list.do?menuNo=204942","KISA 공시")}  ${link("https://opendart.fss.or.kr/disclosureinfo/fnltt/dwld/main.do","DART 별도재무")}</span></p>
    <details><summary>집계 기준, 자료 범위와 출처</summary>
    <p><b>공공</b> 연간 총액은 ${link("https://www.ksecurity.or.kr/user/extra/kisis/31/demandStatistics/statisticsView/jsp/LayOutPage.do?searchYear=2025&searchQuarter=1","2023~2025년 구매수요 통계")}와 2026년 확정 설명자료에서 물리보안을 제외한 금액입니다. 기관별 내역은 장비 6개 분류, 보안 SW, 보안 관련 사업명으로 추린 부분 집계입니다. 사업비 중 보안 비율이 있으면 그 금액만 반영하고, 없으면 해당 사업의 당해 금액을 표시합니다. 2023~2024년에는 구축 사업의 보안 비율이 더 많이 공개돼 연도 간 상세 합계 비교에 주의가 필요합니다.</p>
    <p>구매계획의 발주 여부는 조사 당시 기관 응답입니다. 2027년은 예정 자료입니다. ${link("https://data.kosw.or.kr/egovdata/cmm/main/demandForecastList.do?releaseId=1794200480758","2026년 예정")}과 같은 6개 장비 분류로 비교합니다. ‘암호 및 인증’처럼 한 분야에 여러 제품이 들어갈 수 있어 사업명에 나온 대표 키워드로 한 번만 배정합니다.</p>
    <p><b>서울 발주와 계약</b> 서울계약마당에서 보안 관련 검색어 30개로 수집한 2026 회계연도 표본입니다. 동일 공고의 변경과 취소, 계약명과 부서, 일자, 업체, 금액이 같은 중복을 정리하고 총계약과 차수 계약이 함께 확인되면 차수 계약을 우선합니다. 대표사에는 조달기관이 기재될 수 있습니다. 계획, 공고, 계약은 합산하지 않습니다.</p>
    <p><b>민간</b> 투자 연도 다음 해의 KISA 공시를 사용합니다. 기본값은 확인한 공공기관, 학교와 병원을 제외한 기업입니다. 명칭을 정리해 전년과 연결하며, 영업 범위 변경과 사명 변경의 영향을 받을 수 있습니다. IT와 보안 금액이 모두 비어 있거나 0이면 비공개로 봅니다. 인건비를 포함할 수 있는 투자액과 외부 구매액의 범위가 다릅니다. IT 대비 비율은 보안 투자 합계 ÷ IT 투자 합계입니다.</p>
    <p>매출은 국내 상장사 2025년 말 별도재무와 직전 2개년 비교 수치가 일치하는 범위에서 연결합니다. 반도체는 DART 업종명에 반도체가 있거나 삼성전자, SK하이닉스인 경우입니다. 제품은 주요 투자 항목에서 식별한 키워드로 분류합니다. 미기재나 첨부만 있는 공시는 제품별 집계가 제한됩니다.</p>
    <p><b>시장 추정</b> ${link("https://www.accio.gencat.cat/web/.content/bancconeixement/documents/pindoles/ACCIO-ciberseguretat-a-catalunya-pindola-tecnologica-en.pdf#page=20","ACCIÓ 20쪽")}의 2025년 한국 시장 34.62억 달러에 ${link("https://www.federalreserve.gov/releases/g5a/20260105/","미 연준 연평균 환율")} 1,421.3963원을 적용했습니다. 공공과 민간의 위 두 집계와 별개입니다.</p>
    </details>`;
}
function render() { overview();detail(); }
document.addEventListener("click",e=>{
 const b=e.target.closest("[data-action]");
 if(!b||!data)return;
 const {action,key}=b.dataset;
 if(action==="rank"){state.rank=key;detail();return;}
 if(action==="row"){
   const row=document.getElementById(b.getAttribute("aria-controls"));
   row.hidden=!row.hidden;
   b.setAttribute("aria-expanded",String(!row.hidden));return;
 }
 if(action==="next"||action==="prev"){
   state.page+=action==="next"?1:-1;list();el("search").scrollIntoView({block:"center"});return;
 }
 if(["mode","plan","corp"].includes(action)){
   const mode=action==="mode"?key:action;
   resetCuts();state.mode=mode;state.year=action==="mode"?(isCorp()?2025:2026):Number(key);
   detail();el("explore").scrollIntoView({block:"start"});return;
 }
 if(action==="reset"){
   resetCuts();state.scope="기업";state.size="";state.exclude=false;render();return;
 }
 if(!["p","group","org"].includes(action))return;
 if(action==="group"){state.p="";state.field="";}
 if(action!=="org")state.org="";
 state[action]=key===state[action]?"":key;state.page=0;
 detail();
 if(action!=="org" && innerWidth<700)el("search").scrollIntoView({block:"center"});
});
document.addEventListener("input",e=>{
 if(e.target.id!=="sp-search")return;
 state.page=0;state.q=e.target.value;list();
});
document.addEventListener("change",e=>{
 const k=e.target.dataset.filter;
 if(e.target.id==="sp-exclude"){state.exclude=e.target.checked;}
 else if(!k)return;
 else state[k]=k==="year"?Number(e.target.value):e.target.value;
 if(k==="year"||k==="scope")flowSlice=null;
 state.page=0;
 if(k==="sort"){list();return;}
 if(k!=="p")state.p="";
 if(!["field","p"].includes(k))state.field="";
 if(!["group","field","p"].includes(k))state.group="";
 state.org="";render();
});
async function start(){
 try {
  const res=await fetch("data/spending.json",{cache:"no-cache"});
  if(!res.ok)throw Error(String(res.status));
  data=await res.json();render();sources();setupFlow();setupCompare();
 }catch(err){
  el("meta").textContent="보안 지출 자료를 불러오지 못했습니다. 새로고침 후 다시 시도하세요.";
  console.error(err);
 }
}
start();
