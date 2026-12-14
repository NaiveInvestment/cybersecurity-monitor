import {initTheme} from "./common.js";
initTheme();
const $=id=>document.getElementById(id);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>n==null?'—':n.toLocaleString('ko-KR'), pct=(a,b)=>b?(a/b*100).toFixed(1)+'%':'—';
const signed=x=>x==null?'—':(x>0?'+':'')+x;
const delta=x=>`<span class="${x>0?'pos':x<0?'neg':''}">${signed(x)}</span>`;
const link=(url,label)=>/^https:\/\//.test(url)?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`:esc(label);
const labels={AI:'AI, AX 개발',관제:'보안관제, 운영',구축:'구축, 기술지원',개발:'SW, 반도체 개발',연구:'보안 연구, 분석',영업:'영업, 사업개발',인프라:'인프라, DevOps',자문:'컨설팅, 진단',검증:'품질, 검증',기획:'기획, 디자인',지원:'경영, 영업지원',공채:'통합 공채',기타:'기타, 미분류'};
const categories=Object.keys(labels);
function classify(j){
 const s=j.title.replace(/^\[[^\]]*\]\s*/,'');
 if(/AI 탐지 연구|인공지능 솔루션 개발|AI Research Engineer|AI\s?(솔루션 )?(개발|모델)|AX\s?개발|AI\/ML|AI 기반 탐지|머신러닝|딥러닝|인공지능 개발|생성형 AI 개발|LLM.*개발/i.test(s)&&!/영업|사업개발|컨설턴트/.test(s))return 'AI';
 if(/영업관리|영업 지원/.test(s)&&!/영업$/.test(s))return '지원';
 if(/AX연구실|침해사고/.test(s))return '연구';
 if(/컨설팅팀/.test(s))return '자문';
 if(/라이터/.test(s))return '기획';
 if(/MSS팀/.test(s))return '관제';
 if(/KDT|행정|HRM/.test(s))return '지원';
 if(/일반 영업|프리세일즈|금융영업/.test(s))return '영업';
 if(/AI 엔지니어링|AI 보안 플랫폼 개발/i.test(s))return 'AI';
 if(/기술지원|SW컨설턴트|SW 컨설턴트/.test(s))return '구축';
 if(/통합인증 솔루션 개발|웹 UI 개발|플랫폼 개발/.test(s))return '개발';
 if(/엔지니어/.test(s)&&/서버|시스템/.test(s))return '인프라';
 if(/기술지원|보안 솔루션 엔지니어/.test(s))return '구축';
 if(/그룹 공채|월간 공채/.test(s))return '공채';
 if(/총괄 실장|기술전문위원/.test(s))return '기타';
 return labels[j.cat]?j.cat:'기타';
}
const special=j=>/PMO|시니어|실장|팀장|본부장|전문위원|센터장|총괄|혁신|신사업|FDE|\b(PM|PO|AX)\b|AI|인공지능|글로벌|해외|생성형|딥러닝|사업개발|NDR|차량용|Digital Key/i.test(j.title.replace(/^\[[^\]]*\]/,''));
function level(j){
 if(/인턴/.test(j.title+j.career))return '인턴';
 if(/재확인|확인 필요/.test(j.career))return '미확인';
 if(/경력무관|경력 무관|^무관/.test(j.career))return '무관';
 if(/신입/.test(j.career))return /경력/.test(j.career)?'신입, 경력':'신입';
 return /경력|년/.test(j.career)?'경력':'미확인';
}
const group=(rows,k)=>rows.filter(j=>!k||j.role===k), by=(rows,c)=>rows.filter(j=>!c||j.code===c);
const count=r=>new Set(r.map(j=>j.code)).size;
const disclosed=r=>r.filter(j=>j.people>0);
const people=r=>r.reduce((n,j)=>n+(j.people||0),0)||null;
const rate=(n,base)=>n!=null&&base?(100*n/base).toFixed(2):'—';
const b=(a,v,t,on=false,cl='')=>`<button type="button" data-a="${a}" data-v="${esc(v)}" aria-pressed="${on}" class="${cl}">${t}</button>`;
const option=(v,t,on)=>`<option value="${esc(v)}"${on?' selected':''}>${esc(t)}</option>`;
const modes={live:'보안기업',demand:'수요처',sample:'사람인 표본',extra:'보충 조사',rounds:'공채 비교'};
const params=new URLSearchParams(location.search);
let source=Object.hasOwn(modes,params.get('view'))?params.get('view'):'live',company=params.get('company')||'',role=params.get('role')||'';
let lookback=7,metric='ads',sort='ads',page=0,search='',show='all',layout='rank',matrix='ads',series='150900',comparison='last',roundIndex=-1;
let db,cos,last,coList,chosenDay='',payloadHash;
function rows(s){return (s?.jobs||[]).filter(inWindow)}
function norm(j){return {...j,role:classify(j)}}
const staff=(c)=>cos[c]?.staff?.n;
const filing=c=>staff(c)?link('https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+cos[c].staff.doc,fmt(staff(c))):'—';
const note=t=>`<div class="quiet">${t}</div>`;
const scale=(v,m)=>`<span class="track"><i data-size="width" data-unit="${m?100*(v||0)/m:0}%"></i></span>`;
const empty=t=>`<p class="blank">${t}</p>`;
function iso(day,n){return new Date(Date.parse(day)-86400000*n).toISOString().slice(0,10)}
function comparisonSet(day){
 let prior=db.days.find(d=>d.day===iso(day.day,lookback));
 if(!prior||source!=='live')return null;
 const codes=new Set(day.good.filter(k=>prior.good.includes(k)));
 if(!codes.size||company&&!codes.has(company))return null;
 return {prev:rows(prior).filter(j=>codes.has(j.code)),now:rows(day).filter(j=>codes.has(j.code)),codes,day:prior.day};
}
function compare(cmp,c,k){
 if(!cmp||(c&&!cmp.codes.has(c)))return null;
 const n=by(group(cmp.now,k),c).length,o=by(group(cmp.prev,k),c).length;
 return {n,o,d:n-o,p:o?((n-o)/o*100).toFixed(1)+'%':n?'처음 관측':'—'};
}
const kpi=(label,value,ex)=>`<div><span>${label}</span><strong>${value}</strong><small>${ex}</small></div>`;
// A separate population of employers recruiting for in-house security.
const demandGroups=[
 ['보안 기술',['AI, AX 보안','보안 개발','인프라, 설계','기술, 운영']],
 ['관제와 대응',['보안관제','분석, 대응']],
 ['보안 점검',['진단, 검증']],
 ['관리와 준법',['개인정보, 준법','정책, 관리']],
 ['일반 정보보호',['일반 정보보호']]
];
const dSectors=['금융사','일반 민간','공공기관'];
const dd=()=>source==='demand';
let ddata=null,dRaw='',dSector=params.get('sector')||'',dOrg=params.get('org')||'',dRole=params.get('job')||'',dSearch='',dPage=0,dActive=[],dNew=false;
// Date ranges are inclusive and apply within each observation, before all views.
const dayString=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&iso(x,0)===x?x:'';
let from=dayString(params.get('from')),through=dayString(params.get('to'));
let dateKind=['open','end'].includes(params.get('date'))?params.get('date'):'start';
let recent=[7,30,90].includes(+params.get('days'))?+params.get('days'):0,editing=false;
if(from&&through&&from>through)[from,through]=[through,from];
const dateView=()=>['live','demand','extra'].includes(source);
const dated=()=>dateView()&&!!(from||through||recent);
function dateAnchor(){
 return dd()?ddata?.day:source==='extra'?db.sampleDate:chosenDay||last.day;
}
function dateBounds(){
 const at=dateAnchor();
 return recent&&at?[iso(at,recent-1),at]:[from,through];
}
function inWindow(j){
 if(!dated())return true;
 const [lo,hi]=dateBounds();
 const start=j.start,end=j.end;
 if(dateKind==='open')return !!start&&(!hi||start<=hi)&&(!lo||(end||(source==='extra'?start:dateAnchor()))>=lo);
 const value=dateKind==='end'?end:start;
 return !!value&&(!lo||value>=lo)&&(!hi||value<=hi);
}
function rememberWindow(q){
 if(!dated())return;
 if(dateKind!=='start')q.set('date',dateKind);
 if(recent)q.set('days',String(recent));
 else{if(from)q.set('from',from);if(through)q.set('to',through)}
}
function resetWindow(){from=through='';recent=0;editing=false;dateKind='start'}
function refreshWindow(){clear();resetDemandList();dirPage=0;render()}
function periodBar(){
 if(!dateView()||!dateAnchor())return '';
 const [a,z]=dateBounds(),custom=dated()&&!recent;
 const hint=dateKind==='open'?'선택 기간과 접수 기간이 하루라도 겹치는 공고입니다. 마감 미정은 관측일까지 계산합니다.':dateKind==='end'?'마감일이 공개된 공고만 표시합니다.':'시작일과 종료일을 포함합니다.';
 return `<div class="windowbar">
 <div class="decisions">
 <select id="dateKind" aria-label="공고 날짜 기준">${[['start','등록일'],['open','접수 기간'],['end','마감일']].map(([k,t])=>option(k,t,dateKind===k)).join('')}</select>
 <div class="rangechoices">${[0,7,30,90].map(n=>b('days',n,n?'최근 '+n+'일':'전체',!editing&&(n?recent===n:!dated()))).join('')}${b('specify','','직접 지정',editing||custom)}</div>
 ${dated()&&!editing?`<strong>${a||'처음'} ~ ${z||'마지막'}</strong>`:''}
 </div>
 ${editing?`<form id="setWindow"><label>시작일<input type="date" id="windowFrom" value="${a}"></label><span>~</span><label>종료일<input type="date" id="windowTo" value="${z}"></label><button type="submit" class="applyrange">적용</button>${b('cancelrange','','취소')}<span id="dateError" role="alert"></span></form>`:''}
 ${dated()||editing?note(esc(dateAnchor())+' 기준으로 수집된 공고 안에서 검색합니다. '+hint):''}</div>`;
}
function pendingReason(x){
 if(/솔루션|SI\b|구축|기술지원|엔지니어 파견|컨설팅|영업/i.test(x.title))return '자사 보안 업무인지 고객사 대상 업무인지 확인 필요';
 if(/계열|그룹|자회사|해외|법인/.test(x.title))return '공고에 적힌 회사와 실제 근무 법인 확인 필요';
 if(ddata.listed?.matches[x.org])return '상장사 확인, 사내 보안 담당 여부 확인 필요';
 return '기업 분류와 직접 채용 여부를 확인할 근거 부족';
}
$('hire').addEventListener('submit',e=>{
 if(e.target.id!=='setWindow')return;
 e.preventDefault();
 const a=$('windowFrom').value,z=$('windowTo').value;
 if(!a&&!z||a&&z&&a>z){
 $('dateError').textContent=!a&&!z?'시작일이나 종료일을 선택해 주세요.':'종료일은 시작일과 같거나 그 이후여야 합니다.';return;
 }
 from=a;through=z;recent=0;editing=false;refreshWindow();
});
const dUrl='data/hiring-demand.json';
const orgCount=rows=>new Set(rows.map(r=>r.org)).size;
const orgName=(rows,id)=>rows.find(v=>v.org===id)?.company||'전체 기업과 기관';
function shortOrg(n){
 const s=n.replace(/\s*\(.*$/,'')||n;
 return s.length>10?s.slice(0,9)+'…':s;
}
function demandLayout(jobs){
 const jobFamily=new Map(demandGroups.flatMap(([,keys],i)=>keys.map(k=>[k,i])));
 const counts=new Map();
 for(const j of jobs)counts.set(j.org,(counts.get(j.org)||0)+1);
 const order=[...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a)||a.localeCompare(b,'ko'));
 const main=order.length>15?order.slice(0,10):order;
 const byType=!dSector&&!dOrg;
 const paths=jobs.map(j=>[byType?j.sector:level(j),jobFamily.get(j.role),j.role,main.includes(j.org)?j.org:'*']);
 const companies=[...new Set(paths.map(r=>r[3]))];
 return {paths,companies,groups:demandGroups,jobFamily,byType,
  firmLabel:k=>k==='*'?'그 외 '+(order.length-main.length)+'곳':shortOrg(orgName(jobs,k))};
}
const privateGroup='일반 민간';
let sizeScope=params.get('size')||'sales',stockMarket=params.get('exchange')||'',industry=params.get('industry')||'',filingMode=params.get('filing')||'',minCap=Number(params.get('cap'))||0;
let dirPage=0,dirText='',dirOpen=params.has('directory'),allStocks=params.get('directory')==='all',afterOnly=params.get('incident')==='after',caseOpen=afterOnly;
const priority=()=>dSector===privateGroup&&ddata.listed;
const within=(x,k)=>sizeScope==='all'||!!x&&x.group===privateGroup&&
 (sizeScope==='listed'||sizeScope==='sales'&&x.sales>=300000000000||sizeScope==='unknown'&&x.sales==null||sizeScope==='small'&&x.sales!=null&&x.sales<300000000000)&&
 (!stockMarket||x.market===stockMarket)&&(!industry||x.industry===industry)&&(!filingMode||x.mode===filingMode)&&(!minCap||x.cap>=minCap);
const isScoped=j=>!priority()||within(ddata.listed.companies[ddata.listed.matches[j.org]]);
const caseFor=j=>ddata.news?.cases.find(c=>c.org===j.org);
function distance(j){
 const c=caseFor(j);
 if(!c||!j.start||j.start>ddata.day)return null;
 const days=(Date.parse(j.start)-Date.parse(c.day))/86400000;
 return Number.isInteger(days)?days:null;
}
const post=j=>distance(j)>0;
const timeText=v=>v==null?'날짜 미확인':v===0?'당일':Math.abs(v)+'일 '+(v<0?'전':'후');
const entries=()=>Object.entries(ddata.listed.companies);
function clearSize(v='sales'){
 sizeScope=v;stockMarket=industry=filingMode=dirText='';minCap=dirPage=0;allStocks=false;dirOpen=false;
}
function sizePanel(){
 const l=ddata.listed;if(!l)return '';
 const pool=entries().filter(([,x])=>x.group===privateGroup);
 const n=pool.filter(([,x])=>within(x)).length;
 const parts=[['sales','매출 3천억 이상'],['listed','상장사 전체'],['small','3천억 미만'],['unknown','매출 미확인'],['all','비상장 포함']];
 const chooser=(id,label,items,value)=>`<select aria-label="${label}" id="${id}">${option('',label,!value)}${items.map(x=>option(x,x,x===value)).join('')}</select>`;
 return `<div class="sizepanel">
 <div class="lineup"><div class="segment">${parts.map(([k,t])=>b('dsize',k,t,sizeScope===k)).join('')}</div>
 ${b('directory','',dirOpen?'명단 닫기':'상장사 명단과 검색',dirOpen)}</div>
 ${sizeScope!=='all'?`<div class="narrow">${chooser('exchange','시장 전체',['KOSPI','KOSDAQ'],stockMarket)}
 ${chooser('industry','업종 전체',[...new Set(pool.map(([,x])=>x.industry))].filter(Boolean).sort((a,b)=>a.localeCompare(b,'ko')),industry)}
 ${chooser('filing','정보보호 공시 전체',['의무','자율','미확인'],filingMode)}
 <select id="mincap" aria-label="시가총액">${[0,3000,5000,10000].map(x=>option(x,x?'시총 '+fmt(x)+'억 이상':'시총 전체',x===minCap)).join('')}</select>
 <strong>일반 상장사 ${fmt(n)}곳</strong></div>`:''}
 ${note('2025년 별도 매출 기준, 시총은 '+esc(l.capAsOf)+' 기준입니다. 의무와 자율은 2025년 실적에 대한 공시 구분입니다. 매출 필터와 공시 의무 판정은 별개입니다.')}
 ${l.stale?note('상장 목록 갱신 지연, 직전 정상 자료를 사용합니다.'):''}
 ${dirOpen?`<div id="directory"><div class="lineup"><div class="segment">${b('dirscope','focus','선택 범위',!allStocks)}${b('dirscope','all','전체 상장사 '+fmt(entries().length)+'곳',allStocks)}</div><input type="search" id="dirq" aria-label="상장사 검색" value="${esc(dirText)}" placeholder="회사명 또는 종목코드"></div><div id="dirresults"></div></div>`:''}</div>`;
}
function directory(){
 if(!$('dirresults'))return;
 const l=ddata.listed,q=dirText.toLowerCase().replace(/\s/g,'');
 const all=entries().filter(([k,x])=>(allStocks||x.group===privateGroup&&within(x))&&(k+x.name).toLowerCase().replace(/\s/g,'').includes(q))
  .sort(([,a],[,b])=>(b.sales??-1)-(a.sales??-1)||a.name.localeCompare(b.name,'ko'));
 const end=Math.max(0,Math.ceil(all.length/8)-1);dirPage=Math.min(end,dirPage);
 const amt=(n,m=1)=>n==null?'미확인':fmt(Math.floor(n/m));
 $('dirresults').innerHTML=`<div class="lineup pag"><span>${l.asOf} 상장 목록　${fmt(all.length)}곳 검색　전체 직무 기준</span><div>${dirPage?b('dirpage',dirPage-1,'이전'):''} ${dirPage+1} / ${end+1} ${dirPage<end?b('dirpage',dirPage+1,'다음'):''}</div></div>
 <div class="tablewrap"><table class="issuers"><thead><tr><th>회사 / 종목코드</th><th>분류 / 업종</th><th>별도 매출 (억 원)</th><th>시총 (억 원)</th><th>공시</th><th>공고</th></tr></thead><tbody>
 ${all.slice(8*dirPage,8*dirPage+8).map(([k,x])=>{
 const jobs=ddata.jobs.filter(j=>inWindow(j)&&l.matches[j.org]===k),pending=ddata.pending.filter(j=>inWindow(j)&&l.matches[j.org]===k);
 const vendor=x.group==='보안기업',ad=vendor?last.jobs.filter(j=>inWindow(j)&&j.code===k):jobs;
 const hit=vendor?`<a href="?view=live&amp;company=${k}">${ad.length?ad.length+'건':'보안기업 보기'}</a>`:jobs.length?b('fromdir',k,jobs.length+'건'):pending.length?b('fromdir',k,'분류 보류'):'미관측';
 return `<tr><th>${esc(x.name)}${note(x.market+' '+k)}</th><td>${esc(x.group)}${note(esc(x.industry))}</td><td>${amt(x.sales,1e8)}</td><td>${amt(x.cap)}</td><td>${x.mode}</td><td>${hit}</td></tr>`;
 }).join('')}</tbody></table></div>${note('억 원 미만은 버림 표기합니다. 미관측은 수집한 공고에서 찾지 못한 경우입니다. 공시 미확인은 의무 면제를 뜻하지 않습니다.')}`;
}
function incidentPanel(scoped){
 const n=ddata.news;
 if(!n)return note('뉴스 자료를 확인할 수 없어 사건별 집계를 보류했습니다.');
 const groups=n.cases.map(c=>({c,js:scoped.filter(j=>c.org===j.org)})).filter(x=>x.js.length)
 .sort((a,b)=>b.js.filter(post).length-a.js.filter(post).length||b.c.day.localeCompare(a.c.day));
 const all=groups.flatMap(g=>g.js),after=all.filter(post),before=all.filter(x=>distance(x)<0);
 const orgs=new Set(after.map(j=>j.org)).size;
 return `<div class="incidents">
 <div class="lineup"><div class="ititle"><h2>사건 이후 보안 공고</h2><strong>${orgs}곳　${after.length}건</strong><span>기준일 전 ${before.length}건${all.length-after.length-before.length?'　당일 또는 미확인 '+(all.length-after.length-before.length)+'건':''}</span></div>
 <div class="filters">${b('after','','이후 공고로 필터',afterOnly)}${b('caselist','',caseOpen?'비교 접기':'기업별 전후 비교',caseOpen)}</div></div>
 ${note('최근 90일 내 사건 DB 기준일 또는 기사 발행일과 현재 공고 등록일을 비교했습니다. 실제 침입일, 입사 여부와 채용 사유는 확인되지 않았습니다.')}
 ${caseOpen?`<div class="casegrid"><div class="legend"><span>기업과 사건 출처</span><span>기준일 전과 당일 등</span><span>기준일 후</span></div>
 ${groups.map(({c,js})=>{
 const items=flag=>js.filter(j=>post(j)===flag).sort((a,b)=>distance(a)-distance(b)).map(j=>`<div class="jobtime"><b>${timeText(distance(j))}</b> <span>${link(j.url,j.title)}${note(esc([j.start,j.role,j.career].filter(Boolean).join(' / ')))}</span></div>`).join('');
 return `<div class="caserow"><div><strong>${esc(c.name)}</strong> ${link(c.url,c.day+' '+c.basis)}${note(esc(c.note))}</div><div>${items(false)||'—'}</div><div>${items(true)||'—'}</div></div>`;
 }).join('')||empty('선택한 범위와 연결된 사건이 없습니다.')} </div>`:''}
 </div>`;
}
function dBase(rows,applyTime=true){
 return rows.filter(j=>inWindow(j)&&isScoped(j)&&(!applyTime||!afterOnly||post(j))&&(!dSector||j.sector===dSector)&&(!dOrg||j.org===dOrg)&&(!dRole||j.role===dRole));
}
function resetDemandList(){dPage=0;dSearch='';dNew=false}
function summaryMoney(b){
 return b?(b.won/1e8).toLocaleString('ko-KR',{maximumFractionDigits:2})+'억 원':'—';
}
function dFilters(){
 const queued=dSector==='확인 대기',data=queued?ddata.pending:ddata.jobs;
 const inSector=data.filter(j=>isScoped(j)&&(!dSector||j.sector===dSector));
 const orgs=[...new Set(inSector.map(j=>j.org))].sort((a,b)=>a.localeCompare(b,'ko'));
 const roles=demandGroups.flatMap(([,keys])=>keys);
 if(!orgs.includes(dOrg))dOrg='';
 if(!roles.includes(dRole))dRole='';
 const controls=`<div class="dselect">
 <select aria-label="채용처" id="dorg">${option('','기업과 기관 전체',!dOrg)}${orgs.map(id=>option(id,orgName(inSector,id),id===dOrg)).join('')}</select>
 <select aria-label="보안 직무" id="drole">${option('','모든 보안 직무',!dRole)}${roles.map(k=>option(k,k,k===dRole)).join('')}</select>
 ${b('dreset','','초기화',false)}</div>`;
 const sectors=['',...dSectors,'확인 대기'].map(k=>{
  const n=k==='확인 대기'?ddata.pending.filter(inWindow).length:ddata.jobs.filter(x=>inWindow(x)&&(!k||x.sector===k)).length;
  return b('sector',k,(k==='확인 대기'?'분류 보류':k||'전체')+' <b>'+n+'</b>',dSector===k);
 }).join('');
 return {controls,sectors,data,queued};
}
function dRender(){
 $('asof').textContent='금융사, 일반 민간기업, 공공기관의 보안 직무';
 $('view').innerHTML='';
 if(!ddata){$('view').innerHTML=empty('수요처 자료를 불러오는 중입니다. 잠시 후 다시 확인합니다.');return}
 if(![...dSectors,''].includes(dSector)&&dSector!=='확인 대기')dSector='';
 if(!ddata.news||dSector==='확인 대기')afterOnly=false;
 if(!['all','small','listed','sales','unknown'].includes(sizeScope))sizeScope='sales';
 const {controls,sectors,data,queued}=dFilters();
 const params=new URLSearchParams({view:'demand'});
 rememberWindow(params);
 if(dSector)params.set('sector',dSector);
 if(dOrg)params.set('org',dOrg);
 if(dRole)params.set('job',dRole);
 if(afterOnly)params.set('incident','after');
 if(priority()){
  if(sizeScope!=='sales')params.set('size',sizeScope);
  if(dirOpen)params.set('directory',allStocks?'all':'focus');
  if(stockMarket)params.set('exchange',stockMarket);
  if(industry)params.set('industry',industry);
  if(filingMode)params.set('filing',filingMode);
  if(minCap)params.set('cap',minCap);
 }
 history.replaceState(null,'','?'+params);
 const pick=dBase(data);
 dActive=pick;
 const firms=new Set(pick.map(x=>x.org));
 const spent=[...firms].filter(k=>ddata.budgets[k]);
 const c=ddata.coverage;
 const prior=ddata.prior[0];
 const canCompare=!queued&&prior&&ddata.complete;
 const newRows=canCompare?pick.filter(x=>!prior.jobs.some(y=>y.key===x.key)):[];
 const prev=ddata.history.find(x=>x.day===iso(ddata.day,lookback));
 const diff=prev&&!queued&&ddata.complete&&(!dated()||dateKind==='start'||prev.jobs.every(j=>'end' in j))?pick.length-dBase(prev.jobs).length:null;
 const weekly=ddata.weekly;
 const orgs=[...firms].map(k=>[k,pick.filter(x=>x.org===k)]).sort((a,b)=>b[1].length-a[1].length);
 const money=orgs.filter(([k])=>ddata.budgets[k]).sort(([a],[b])=>(ddata.budgets[b].type==='계획')-(ddata.budgets[a].type==='계획')||ddata.budgets[b].won-ddata.budgets[a].won);
 const comparison=`<label>비교 <select id="dperiod">${[1,7,28].map(n=>option(n,n+'일 전',n===lookback)).join('')}</select></label>`;
 $('asof').textContent=`${ddata.day} 고용24, 잡알리오  |  검색 ${c.filter(x=>x.ok).length}/${c.length}개  |  매일 오전 9시`;
 $('controls').insertAdjacentHTML('afterend',periodBar());
 $('view').innerHTML=`<section class="totals demand">
 <div class="dtools"><div class="dsectors">${sectors}</div>${controls}</div>
 ${priority()?sizePanel():''}
 <div class="dintro">${!ddata.complete?'<b>일부 조회 실패, 증감 비교 중단</b> ':''}${queued?'보안 관련 공고 중 채용 기업의 업종이나 사내 보안 담당 여부를 확인하기 어려운 건입니다. 전체 합계에서 제외합니다. 공고별 사유는 아래 원문 표에 표시합니다.':'탭 숫자는 선택 기간의 공고 수입니다. 분류 보류는 전체에서 제외합니다. 아래는 선택한 범위의 직접 채용 후보입니다.'} ${comparison}</div>
 <div class="values">${kpi('보안 직무 공고',pick.length+'<em>건</em>',esc(dRole||'전체 직무'))}${kpi('기업과 기관',firms.size+'<em>곳</em>',esc(queued?'분류 보류':dSector||'금융, 일반 민간, 공공'))}${kpi('지출 자료 연결',spent.length+'<em>곳</em>','같은 기관명 기준')}${kpi('새로 발견',canCompare?newRows.length+'<em>건</em>':'—',canCompare?prior.day+' 이후':'비교 자료 없음')}${kpi(lookback+'일 전 대비',diff==null?'—':delta(diff)+'<em>건</em>',diff==null?'비교 자료 없음':dBase(prev.jobs).length+' → '+pick.length+'건')}</div>
 ${!queued?incidentPanel(dBase(data,false)):''}
 ${flowPane(pick)}
 ${weekly&&!dated()&&!afterOnly&&!dSector&&!dOrg&&!dRole?`<p>월요일 주간 변화　${Object.entries(weekly.sectors).map(([s,n])=>s+' '+signed(n)+'건').join('　')}</p>`:''}
 <p>기업명 목록 제한 없이 검색했습니다. 공고당 주 직무 한 개를 표시하며, 통합 공고는 보안 직무가 포함된 경우 한 건입니다. 채용 인원은 합산하지 않습니다.</p>
 </section>
 ${!queued?`<section class="box"><div class="lineup"><h2>채용과 보안 지출</h2><a href="spending.html">보안 지출 보기 →</a></div>
 ${note('공공기관은 2026년 보안 사업 구매계획, 기업은 2025년 정보보호 투자 공시입니다. 채용 예산이나 인건비와는 구분합니다. 금액을 누르면 근거를 볼 수 있습니다.')}
 ${money.length?`<div class="tablewrap dmoney"><table><thead><tr><th>기업과 기관</th><th>구분</th><th>공고</th><th>보안 지출</th><th>직무</th></tr></thead><tbody>
 ${money.map(([k,rows])=>{
   const v=ddata.budgets[k];
   return `<tr><th>${b('dorg',k,esc(rows[0].company),k===dOrg)}</th><td>${v.year}년 ${v.type==='계획'?'구매계획':'투자 공시'}</td><td>${rows.length}건</td><td>${b('budget',k,summaryMoney(v),false)}</td><td>${[...new Set(rows.map(x=>x.role))].map(esc).join(' / ')}</td></tr>`;
 }).join('')}</tbody></table></div><div id="dsources" hidden></div>`:empty('같은 이름으로 연결된 지출 자료가 없습니다.')}
 </section>`:''}
 <section class="box" id="openings"><div class="lineup"><h2>${queued?'분류 보류':'수요처 보안 채용'} 원문</h2><div class="filters">${canCompare?b('dnew','','새로 발견 '+newRows.length+'건',dNew):''}<input id="dq" aria-label="수요처 공고 검색" type="search" value="${esc(dSearch)}" placeholder="기관명, 직무, 공고 제목"></div></div><div id="results"></div></section>
 <details class="box"><summary>검색 범위와 집계 기준</summary>
 <p>고용24의 제목 검색 5개와 통합 검색 2개, 잡알리오 키워드 검색 8개를 확인했습니다. 중복 원천 번호와 마감 공고를 제외한 검색 결과 ${fmt(ddata.raw)}건에서 직무와 채용처를 분류했습니다. 검색처 밖의 공고와 첨부파일에만 직무가 적힌 공고는 빠질 수 있습니다.</p>
 <p>상장 보안기업, 경비나 시설 보안, 대행과 외주 신호가 있는 공고는 분리합니다. 제목과 채용처, 기관명과 공시 업종을 기준으로 분류한 후보입니다. 동명이인이나 그룹 공고, 유사한 재게시 등 오분류가 남을 수 있습니다. 미확정 건은 분류 보류에서 검색할 수 있습니다. 신규는 직전 정상 조회일에 없던 공고입니다.</p>
 <p>${c.map(x=>esc(x.src+' '+x.q+' '+(x.ok?'완료':'실패'))).join(' / ')}</p>
 <p>보안 지출 자료 ${ddata.spendingAsOf} 기준. 기관명과 법인 표기를 정리한 뒤 일치하는 항목만 연결합니다. 공공기관의 연간 구매계획은 실제 집행액과 다를 수 있습니다.</p></details>`;
 bindFlow();dList();directory();
}
function dBudget(k){
 const v=ddata.budgets[k],el=$('dsources');
 el.hidden=false;
 el.innerHTML=`<h3>${esc(v.name)}　${v.year}년 ${fmt(v.won)}원</h3>
 ${v.items.map(x=>`<div>${esc(x.t)}　<b>${fmt(x.v)}원</b></div>`).join('')}
 ${link(v.type==='계획'?ddata.publicLink:'https://isds.kisa.or.kr/kr/publish/list.do?menuNo=204942',v.type==='계획'?'공공 구매계획 원문':'KISA 정보보호 공시') }`;
 el.scrollIntoView({block:'nearest'});
}
function dList(){
 const prior=ddata.prior[0];
 const isNew=x=>prior&&ddata.complete&&dSector!=='확인 대기'&&!prior.jobs.some(v=>v.key===x.key);
 const rows=(subset||dActive).filter(x=>(!dNew||isNew(x))&&[x.company,x.title,x.role,x.note,x.sector].join(' ').toLowerCase().includes(dSearch.trim().toLowerCase())).sort((a,b)=>(b.start||'').localeCompare(a.start||'')||a.company.localeCompare(b.company,'ko'));
 const last=Math.max(0,Math.ceil(rows.length/15)-1);
 dPage=Math.min(dPage,last);
 const formatDate=d=>d||'미정';
 $('results').innerHTML=`<div class="lineup pag"><span>${subset?esc(flowTarget(pin)?.title||'선택 범위')+' / ':''}검색 결과 ${rows.length}건 ${subset?b('dall','','선택 해제',false):''}</span><div>${dPage?b('dpage',dPage-1,'이전'):''} ${dPage+1} / ${last+1} ${dPage<last?b('dpage',dPage+1,'다음'):''}</div></div>
 <div class="tablewrap"><table class="jobs djobs"><thead><tr><th>채용처</th><th>직무</th><th>공고 제목과 원문</th><th>경력</th><th>등록 / 마감</th></tr></thead><tbody>
 ${rows.slice(dPage*15,dPage*15+15).map(x=>`<tr><th>${b('dorg',x.org,esc(x.company),x.org===dOrg)}${note(esc(x.sector))}</th><td>${esc(x.role)}</td><td>${link(x.url,x.title)}${note((isNew(x)?'새로 발견 / ':'')+esc(x.src)+(dSector==='확인 대기'?' / '+pendingReason(x):'')+(x.note?' / '+esc(x.note):''))}</td><td>${esc(x.career)}</td><td>${esc(formatDate(x.start))} / ${esc(formatDate(x.end))}</td></tr>`).join('')}
 </tbody></table></div>`;
}
function listScope(){
 if(dd()){resetDemandList();$('dq').value='';$('openings').querySelector('[data-a=dnew]')?.setAttribute('aria-pressed','false');dList();return}
 clear();$('q').value='';$('kind').value='all';renderList();
}
async function demandRefresh(){
 try{
  const response=shared?null:await fetch(dUrl,{cache:'no-store'});
  if(!shared&&!response.ok)throw Error('demand');
  const raw=shared?JSON.stringify(shared.demand):await response.text();
  if(raw!==dRaw){
   const v=JSON.parse(raw);
   if(!v.jobs||!v.coverage||!v.pending)throw Error('demand');
   ddata=v;dRaw=raw;
   if(dd()&&db)render();
  }
 }catch{if(dd())$('warning').textContent='수요처 자료 갱신이 지연되고 있습니다. 화면의 기준일을 확인하세요.'}
}

// A job follows exactly one route through the four columns.
const families=[
 ['개발과 연구',['AI','개발','연구','검증']],
 ['보안 서비스',['관제','자문']],
 ['구축과 인프라',['구축','인프라']],
 ['사업과 지원',['영업','기획','지원']],
 ['통합 및 기타',['공채','기타']]
];
const familyIndex=new Map(families.flatMap(([,keys],f)=>keys.map(k=>[k,f])));
let chart=null,flowStep=1,pin='',subset=null;
const amountOf=items=>metric==='people'?people(items)||0:items.length;
const flowUnit=()=>metric==='people'?'명':'건';
function buildFlow(pick){
 const jobs=metric==='people'?disclosed(pick):pick;
 const d=dd()?demandLayout(jobs):null;
 const groups=d?.groups||families;
 const paths=d?.paths||jobs.map(j=>[level(j),familyIndex.get(j.role),j.role,j.code]);
 const route=(col,key)=>jobs.filter((j,i)=>paths[i][col]===key);
 const roleOrder=groups.flatMap(([,keys])=>keys);
 const companies=d?.companies||[...new Set(jobs.map(j=>j.code))];
 // Order employers by the vertical center of their incoming roles to limit crossings.
 const center=code=>{
   const rows=route(3,code);
   return rows.reduce((s,j)=>s+roleOrder.indexOf(j.role)*amountOf([j]),0)/amountOf(rows);
 };
 companies.sort((a,b)=>a==='*'?1:b==='*'?-1:center(a)-center(b)||amountOf(route(3,b))-amountOf(route(3,a)));
 const levels=d?.byType?dSectors:['경력','신입, 경력','신입','인턴','무관','미확인'];
 const names=[k=>k==='무관'?'경력 무관':k,k=>groups[k][0],k=>dd()?k:labels[k],k=>dd()?d.firmLabel(k):cos[k].name];
 const nodes=new Map(),edges=new Map();
 const cols=[levels,groups.map((_,i)=>i),roleOrder,companies].map((keys,col)=>keys.map((key,i)=>{
   const rows=route(col,key);
   const id='n'+col+'-'+i;
   const tone=col===0?5:col===1?key:col===2?(d?.jobFamily||familyIndex).get(key):5;
   const n={id,col,key,rows,title:names[col](key),size:amountOf(rows),tone};
   if(n.size)nodes.set(id,n);
   return n;
 }).filter(n=>n.size));
 const height=Math.max(companies.includes('*')?444:164,cols[0].length*60,cols[1].length*69,cols[2].length*40,cols[3].length*34);
 const bundled=companies.includes('*');
 const ratio=Math.min(9,...cols.map((col,i)=>(i===3&&bundled?86:Math.min(74,height/col.length-5))/Math.max(1,...col.map(n=>n.size))));
 cols.forEach((col,c)=>col.forEach((n,i)=>{
   n.y=c===3&&bundled?(n.key==='*'?height-47:(height-94)*(i+.5)/(col.length-1)):height*(i+.5)/col.length;
   n.w=n.size*ratio;
   n.entry=n.exit=n.y-n.w/2;
 }));
 const gaps=cols.slice(0,-1).map((col,c)=>col.flatMap(a=>cols[c+1].flatMap(z=>{
   const rows=a.rows.filter(r=>z.rows.includes(r));
   if(!rows.length)return [];
   const size=amountOf(rows),w=size*ratio;
   const edge={id:'e'+edges.size,title:a.title+' → '+z.title,rows,size,tone:c===0?z.tone:a.tone,
     y1:a.exit+w/2,y2:z.entry+w/2,w,from:a,to:z};
   a.exit+=w;z.entry+=w;
   edges.set(edge.id,edge);
   return [edge];
 })));
 return {jobs,cols,gaps,edges,nodes,height,total:amountOf(jobs)};
}
function flowPane(pick){
 chart=buildFlow(pick);pin='';subset=null;
 const {total,height,gaps,cols}=chart,unit=flowUnit();
 const byType=dd()&&!dSector&&!dOrg;
 const headers=[byType?['수요처','채용 주체 기준']:['경력 조건','공고의 지원 요건'],['직무군','세부 직무의 합계'],['세부 직무','주요 업무 기준'],dd()?['채용처',orgCount(chart.jobs)+'곳에서 관측']:['채용 기업',count(chart.jobs)+'개사에서 관측']];
 const renderNode=n=>{
   const value=n.size+unit,share=pct(n.size,total);
   return `<button type="button" class="hn tone${n.tone}" data-flow="${n.id}" data-key="${esc(n.key)}" aria-pressed="false" aria-label="${esc(n.title)} ${value} ${share}" data-size="--stem" data-unit="${Math.max(22,n.w)}px"><b>${esc(n.title)}</b><span>${value}${n.col<3?`<small>${share}</small>`:''}</span></button>`;
 };
 const draw=(e)=>{
   const d=`M0 ${e.y1} C52 ${e.y1} 68 ${e.y2} 120 ${e.y2}`;
   return `<g class="tone${e.tone}" data-flow="${e.id}"><path d="${d}" stroke="transparent" stroke-width="${Math.max(e.w,8)}"/><path class="ribbon" d="${d}" stroke-width="${e.w}"/><path class="lit" d="${d}" stroke-width="0"/></g>`;
 };
 const columns=cols.map((col,i)=>`<section class="hc c${i}"><div class="hcap"><h3>${headers[i][0]}</h3><small>${headers[i][1]}</small></div><div class="hstack">${col.map(renderNode).join('')}</div></section>${i<3?`<svg class="hgap g${i}" aria-hidden="true" viewBox="0 0 120 ${height}" preserveAspectRatio="none" fill="none">${gaps[i].map(draw).join('')}</svg>`:''}`).join('');
 return `<section id="flow" aria-label="채용 흐름">
 <div class="hfbar"><div><h2>채용 흐름 <span>${total?fmt(total)+unit:'미확인'}</span></h2>
 <span class="hdesc" data-rest="${metric==='people'?`인원 공개 ${chart.jobs.length}/${pick.length}건 기준`:'선이 굵을수록 공고가 많습니다.'}">${metric==='people'?`인원 공개 ${chart.jobs.length}/${pick.length}건 기준`:'선이 굵을수록 공고가 많습니다.'}</span></div>
 ${source==='live'?`<div class="segment">${b('metric','ads','공고 수',metric==='ads')}${b('metric','people','공개 인원',metric==='people')}</div>`:''}</div>
 ${!total?empty(metric==='people'?'이 조건에서 모집 인원을 공개한 공고가 없습니다.':'선택한 범위에서 관측한 공고가 없습니다.'):`
 <div class="hstages" role="group" aria-label="연결 구간">${[byType?'수요처 → 직무군':'경력 → 직무군','직무군 → 직무','직무 → 기업'].map((t,i)=>b('stage',i,t,i===flowStep)).join('')}</div>
 <div class="hdiagram${cols[3].some(n=>n.key==='*')?' bundled':''}" data-stage="${flowStep}" data-size="--fh" data-unit="${height}px">${columns}</div>
 <div class="hfoot">
 <div id="hread" aria-live="polite"></div>
 <button id="hclear" type="button" hidden>선택 해제</button>
 <button id="hanalyze" type="button" hidden></button>
 <button id="hlist" type="button">공고 원문 보기 ↓</button></div>`}
 </section>`;
}
function flowTarget(id){return chart?.nodes.get(id)||chart?.edges.get(id)}
function paintFlow(id){
 const target=flowTarget(id),sel=flowTarget(pin),unit=flowUnit();
 const chosen=new Set(target?.rows||chart.jobs);
 const selected=target?.size||chart.total;
 const related=v=>amountOf(v.rows.filter(j=>chosen.has(j)));
 $('flow').querySelectorAll('[data-flow]').forEach(el=>{
   const n=flowTarget(el.dataset.flow),hit=related(n);
   if(n.from){
     el.querySelector('.lit').setAttribute('stroke-width',target?n.w*hit/n.size:0);
     el.classList.toggle('muted',!!target);
     return;
   }
   el.classList.toggle('faint',!hit);
   el.classList.toggle('highlight',n===target);
   el.setAttribute('aria-pressed',String(n===sel));
   const show=hit||n.size;
   const share=hit&&n!==target?selected:chart.total;
   el.querySelector('span').innerHTML=show+unit+(n.col<3?`<small>${pct(show,share)}</small>`:'');
 });
 const read=$('hread');
 const hint=$('flow').querySelector('.hdesc');
 hint.textContent=target?target.title+'   '+target.size+unit+' ('+pct(target.size,chart.total)+')':hint.dataset.rest;
 read.textContent=target?target.title+'   '+target.size+unit+'  /  화면 합계의 '+pct(target.size,chart.total)+'  /  '+(dd()?orgCount(target.rows)+'곳':count(target.rows)+'개사'):'항목이나 연결선을 선택하면 해당 경로와 공고를 볼 수 있습니다.';
 $('hclear').hidden=!sel;
 const key=sel?.from?sel.to:sel;
 $('hanalyze').hidden=!key||key.col<2||key.key==='*';
 if(key)$('hanalyze').textContent=key.col===3?(dd()?'채용처 분석':'기업 분석'):'직무 분석';
 $('hlist').textContent=(sel?'선택 공고 ':'공고 원문 ')+(sel?.rows||chart.jobs).length+'건 보기 ↓';
}
function bindFlow(){
 if(!$('hread'))return;
 const chartBox=$('flow').querySelector('.hdiagram');
 const pinTo=id=>{
   pin=pin===id?'':id;
   subset=flowTarget(pin)?.rows||null;
   paintFlow(pin);listScope();
 };
 const preview=e=>{
   const id=e.target.closest('[data-flow]')?.dataset.flow;
   if(id&&!pin)paintFlow(id);
 };
 chartBox.addEventListener('pointerover',e=>{if(e.pointerType!=='touch')preview(e)});
 chartBox.addEventListener('pointerleave',()=>paintFlow(pin));
 chartBox.addEventListener('focusin',preview);
 chartBox.addEventListener('focusout',()=>paintFlow(pin));
 chartBox.addEventListener('click',e=>{
   const node=e.target.closest('[data-flow]');
   if(node)pinTo(node.dataset.flow);
 });
 $('hclear').onclick=()=>pinTo('');
 $('flow').onkeydown=e=>{if(e.key==='Escape')pinTo('')};
 $('hlist').onclick=()=>{
   subset=flowTarget(pin)?.rows||chart.jobs;
   listScope();$('openings').scrollIntoView({block:'start'});
 };
 $('hanalyze').onclick=()=>{
   const s=flowTarget(pin),n=s.to||s;
   if(dd()){
     if(n.col===3){dOrg=n.key;if(s.from)dRole=s.from.key}
     if(n.col===2)dRole=n.key;
     resetDemandList();render();jump();return;
   }
   if(n.col===3){company=n.key;if(s.from)role=s.from.key}
   if(n.col===2)role=n.key;
   clear();render();jump();
 };
 paintFlow('');
}

function applySizes(){
 for(const e of $('view').querySelectorAll('[data-size]')){
  if(['width','height','--stem','--weight','--fh'].includes(e.dataset.size))e.style.setProperty(e.dataset.size,e.dataset.unit);
 }
}
function render(){paintPage();applySizes()}
function paintPage(){
 document.querySelector('#hire .windowbar')?.remove();
 document.querySelector('#hire h1').textContent=dd()?'보안 직무 채용':'보안기업 채용';
 document.title=document.querySelector('#hire h1').textContent+' | 사이버보안 모니터';
 const daily=source==='live',rd=source==='rounds';
 const day=db.days.find(d=>d.day===chosenDay)||last;
 const all=daily?rows(day):source==='sample'?db.sample:db.examples.filter(inWindow);
 const current=by(all,company),pick=group(current,role),cmp=comparisonSet(day);
 const name=company?cos[company].name:'시장 전체';
 const who=company&&daily&&!day.good.includes(company)?'조회 실패':company&&!current.length?'공고 미관측':'';
 $('asof').textContent=rd?'지원 직무 수 기준, 자소설닷컴':daily?`${day.day}  고용24  |  ${day.good.length}/${coList.length}개사 조회  |  매일 오전 9시`:`${db.sampleDate} 별도 조사  |  자동 추적과 별도 집계`;
 $('firm').innerHTML=option('','시장 전체',!company)+coList.map(c=>option(c.code,c.name+' ('+(by(all,c.code).length||'미관측')+')',c.code===company)).join('');
 $('role').innerHTML=option('','모든 직무',!role)+categories.map(k=>option(k,labels[k]+' ('+group(current,k).length+')',k===role)).join('');
 document.querySelector('.picks').hidden=rd||dd();document.querySelector('.guide').hidden=dd();
 $('controls').innerHTML=`<div class="segment">${Object.entries(modes).map(([v,l])=>b('mode',v,l,v===source)).join('')}</div>`+(daily?`<div class="period"><label>관측일 <select id="day">${db.days.slice().reverse().map(d=>option(d.day,d.day,d===day)).join('')}</select></label><label>비교 <select id="period">${[1,7,28].map(n=>option(n,n+'일 전',lookback===n)).join('')}</select></label></div>`:'');
 if(dd()){dRender();return}
 if(dateView())$('controls').insertAdjacentHTML('afterend',periodBar());
 const query=new URLSearchParams({view:source});
 rememberWindow(query);
 if(company)query.set('company',company);
 if(role)query.set('role',role);
 history.replaceState(null,'','?'+query);
 if(rd){renderRounds();return}
 const diff=compare(cmp,company,role);
 const firmSet=company?[company]:[...new Set(pick.map(j=>j.code))];
 const base=firmSet.reduce((n,c)=>n+(staff(c)||0),0);
 const counted=pick.filter(j=>staff(j.code));
 const total=people(pick);
 const missing=firmSet.filter(c=>!staff(c)).length;
 let msg=daily?'매일 같은 명칭의 공고를 묶습니다.':source==='sample'?'20개사에서 읽은 72건 중 타 법인, 휴직 대체, 직무 미분리 5건 제외. 3개사는 일부만 확인했습니다.':'직책과 재공고를 확인한 개별 사례입니다. 마감된 공고, 상시채용, 그룹 공채도 포함합니다.';
 if(daily&&day.good.length<coList.length)msg+=' 조회 실패 기업 '+coList.filter(c=>!day.good.includes(c.code)).map(c=>c.name).join(', ')+'.';
 let currentLabel=role?labels[role]:'전체 직무';
 let dataLabel=daily?'공고 묶음':'공고';
 let totals=kpi(dataLabel,who?'—':pick.length+'<em>건</em>',who||`${count(pick)}개사에서 관측`);
 totals+=kpi('공개 모집 인원',total?total+'<em>명</em>':'—',daily?`인원 표기 ${disclosed(pick).length}/${pick.length}건`:'모집 인원 미집계');
 totals+=kpi(company?'회사 직원 수':'해당 기업 직원 수',company?filing(company):base?fmt(base)+'<em>명</em>':'—',`2026.06 공시${missing?' / '+missing+'개사 미확인':''}`);
 totals+=kpi('직원 100명당 공고',who?'—':rate(counted.length,base)+(base?'<em>건</em>':''),`공개 모집 ${rate(people(counted),base)}${people(counted)&&base?'명':''} / 100명`);
 totals+=daily?kpi(lookback+'일 전 대비',diff?delta(diff.d)+'<em>건</em>':'—',diff?`${diff.o} → ${diff.n}건 / ${diff.p}`:'비교 자료 없음'):kpi('경력자 대상',pick.filter(j=>level(j)==='경력').length+'<em>건</em>','공고 경력란 기준');
 const sub=daily?(cmp?`${cmp.day}와 양일 조회한 ${cmp.codes.size}개사 기준으로 비교합니다.`:`${iso(day.day,lookback)}의 비교 가능한 관측치가 없습니다.`):msg;
 const focused=role||company;
 $('view').innerHTML=`<section class="totals"><div class="scope"><h2>${esc(name)} <span> / ${currentLabel}</span></h2>${focused?b('clear','','선택 해제'):''}<div class="insight">${contextLine(all,pick,company,role,current)}</div></div><div class="values">${totals}</div>
 ${flowPane(pick)}
 <p>${sub} ${daily?'모집 인원 미공개 공고는 인원 합계에서 제외합니다. '+(day.good.length<43?msg:''):''}</p></section>
 ${feature(pick)}
 ${timeline(day)}
 <div class="duo" id="ranking">${roles(current,cmp,name)}${leaders(group(all,role),cmp,currentLabel)}</div>
 <div id="cross">${cross(all)}</div><section class="box" id="openings"><div class="lineup"><h2>${esc(name)} 공고 원문</h2><div class="filters"><input id="q" type="search" placeholder="기업명, 직무, 키워드" aria-label="공고 검색" value="${esc(search)}"><select aria-label="공고 유형" id="kind">${[['all','모두 보기'],['special','주목 직무'],['mgr','책임자, PM'],['exp','경력자 대상'],['entry','신입, 인턴'],...(daily?[['new','신규 후보'],['known','인원 공개'],['repeat','재등장 후보']]:[])].map(([v,t])=>option(v,t,show===v)).join('')}</select></div></div><div id="results"></div></section>
 ${daily?aux(day):''}`;
 active=pick;market=all;bindFlow();
 renderList();
}
let active=[],market=[];
function cross(all){
 const keys=categories.filter(k=>group(all,k).length);
 const short={AI:'AI, AX',관제:'관제',구축:'구축',개발:'SW, 칩',연구:'분석',영업:'영업',인프라:'인프라',자문:'컨설팅',검증:'검증',기획:'기획',지원:'지원',공채:'공채',기타:'기타'};
 const arr=coList.map(c=>[c,by(all,c.code)]).filter(e=>e[1].length).sort((a,b)=>b[1].length-a[1].length);
 const row=(c,j)=>{
 const code=c?.code||'',name=c?.name||'시장 전체';
 return `<tr><th>${b('firm',code,esc(name),code===company)}</th><td><b>${j.length}</b></td>${keys.map(k=>{
 const n=group(j,k).length;
 const v=matrix==='ads'?n:n/j.length;
 const color=Math.min(1,v/(matrix==='ads'?5:1));
 return `<td>${n?`<button data-a="cell" data-v="${code}|${k}" title="${name} / ${labels[k]} / ${n}건 (${pct(n,j.length)})" aria-label="${name} ${labels[k]} ${n}건" aria-pressed="${company===code&&role===k}" data-size="--weight" data-unit="${Math.round(6+color*22)}%">${matrix==='ads'?n:pct(n,j.length)}</button>`:'<span>—</span>'}</td>`
 }).join('')}</tr>`;
 };
 return `<section class="box"><div class="lineup"><h2>기업별 직무 분포</h2><div class="segment">${b('matrix','ads','공고 수',matrix==='ads')}${b('matrix','share','기업 내 비중',matrix==='share')}</div></div>
 ${note('셀을 누르면 해당 기업과 직무가 함께 선택됩니다. '+(matrix==='ads'?'단위는 건이며 5건 이상은 같은 농도입니다.':'각 행의 공고 합계를 100%로 계산합니다. 합계 열은 공고 수입니다.'))}
 <div class="tablewrap gridwrap"><table class="grid"><thead><tr><th>기업</th><th>합계</th>${keys.map(k=>`<th>${b('column',k,short[k],role===k)}</th>`).join('')}</tr></thead><tbody>${row(null,all)}${arr.map(([c,j])=>row(c,j)).join('')}</tbody></table></div>
 ${note('AI, AX는 개발과 탐지 연구, 관제는 위탁 운영과 MSS, 구축은 기술지원과 유지보수를 포함합니다. 여러 직무를 묶은 공채는 따로 표시합니다.')}</section>`
}
function contextLine(all,pick,company,role,current){
 if(!pick.length)return '해당 조건에서 확인한 공고가 없습니다. 다른 자료원에서도 확인해 보세요.';
 const [k,n]=categories.map(k=>[k,group(pick,k).length]).sort((a,b)=>b[1]-a[1])[0];
 const m=group(all,k);
 if(company)return `${esc(cos[company].name)}의 ${labels[k]} 비중 <b>${pct(n,current.length)}</b> (${n}/${current.length}건) <span>시장 전체 ${pct(m.length,all.length)} (${m.length}/${all.length}건)</span>`;
 if(role)return `${labels[k]} <b>${pct(n,all.length)}</b> (${n}/${all.length}건) <span>${count(m)}개사에서 모집</span>`;
 return `${[['관제','관제'],['AI','AI, AX 개발']].filter(([k])=>group(all,k).length).map(([k,t])=>`${t} <b>${group(all,k).length}건</b> (${pct(group(all,k).length,all.length)})`).join('　')} <span>${labels[k]} ${n}건, ${count(m)}개사</span>`;
}
function roles(current,cmp,name){
 let data=categories.map(k=>({k,j:group(current,k),d:compare(cmp,company,k)})).filter(o=>o.j.length||o.d?.o);
 let val=o=>metric==='people'?people(o.j):o.j.length;
 data.sort((a,b)=>val(b)-val(a)||b.j.length-a.j.length);
 const max=val(data[0]||{j:[]}),all=metric==='people'?people(current):current.length;
 return `<section class="box"><div class="lineup"><h2>직무별 구성</h2><div class="segment">${b('metric','ads','공고 수',metric==='ads')}${source==='live'?b('metric','people','공개 인원',metric==='people'):''}</div></div>
 ${note(esc(name)+' 안에서 직무를 선택하면 기업표와 공고가 바뀝니다.')}
 <div class="bars"><div class="hrow legend"><span>직무</span><span></span><span>${metric==='people'?'명':'건'}</span><span>비중</span><span>${metric==='people'?'공개 건':source==='live'?'증감':'기업'}</span></div>
 ${data.map(o=>b('role',o.k,`<span>${labels[o.k]}</span>${scale(val(o),max)}<b>${fmt(val(o))}</b><span>${val(o)==null?'—':pct(val(o),all)}</span><span>${metric==='people'?disclosed(o.j).length:source==='live'?delta(o.d?.d):count(o.j)}</span>`,o.k===role,'hrow')).join('')||empty('이 자료원에서 일치하는 직무가 없습니다.')}
 </div>${note(metric==='people'?'공개된 모집 인원 합계 기준입니다. 미공개는 —로 표시합니다.':'공고 수 기준입니다. 통합 공채는 세부 직무로 중복 배분하지 않습니다.')}</section>`;
}
function leaders(r,cmp,label){
 const data=coList.map(c=>{const j=by(r,c.code),d=compare(cmp,c.code,role);return {c,j,d,ads:j.length,per:staff(c.code)?100*j.length/staff(c.code):null,people:people(j),change:d?.d}}).filter(o=>o.ads||o.d?.o);
 data.sort((a,b)=>(b[sort]??-1e6)-(a[sort]??-1e6)||b.ads-a.ads);
 const max=Math.max(0,...data.map(v=>v.ads));
 return `<section class="box"><div class="lineup"><h2>기업 비교</h2><select id="sort" aria-label="기업 정렬">${[['ads','공고 많은 순'],['per','100명당 공고 순'],...(source==='live'?[['people','공개 인원 순'],['change','증가 순']]:[])].map(([k,l])=>option(k,l,sort===k)).join('')}</select></div>
 ${note('시장 전체 / '+label+' / 기업명을 선택하면 직무 구성을 볼 수 있습니다.')}
 <div class="tablewrap firmtable"><table><thead><tr><th>기업</th><th>공고</th><th>직원 수</th><th>100명당<br>공고</th>${source==='live'?'<th>공개<br>인원</th><th>증감</th>':'<th>경력</th>'}</tr></thead><tbody>
 ${data.map(({c,j,d,ads,n,people:p})=>`<tr class="${company===c.code?'chosen':''}"><th>${b('firm',c.code,esc(c.name),c.code===company)}</th><td><div class="countbar">${scale(ads,max)}<b>${ads}</b></div></td><td>${filing(c.code)}</td><td>${rate(ads,staff(c.code))}</td>${source==='live'?`<td>${fmt(p)}</td><td>${delta(d?.d)}</td>`:`<td>${j.filter(z=>level(z)==='경력').length}</td>`}</tr>`).join('')}</tbody></table>
 ${data.length?'':empty('해당 기업이 없습니다.')}</div>${note('직원 수는 반기보고서에 연결됩니다. 단위는 건, 명입니다.')}</section>`;
}

function timeline(day){
 if(source!=='live')return '';
 const days=db.days.filter(d=>d.day<=day.day).slice(-28);
 if(days.length<2)return '';
 const common=days[0].good.filter(c=>(!company||company===c)&&days.every(d=>d.good.includes(c)));
 if(!common.length)return note('조회 기간에 공통 기업이 없습니다.');
 const series=days.map(d=>({x:d.day,n:group(rows(d).filter(j=>common.includes(j.code)),role).length}));
 const high=Math.max(...series.map(v=>v.n),1);
 return `<section class="box"><h2>공고 수 추이</h2>${note('최근 '+days.length+'회 공통 조회 '+common.length+'개사 / 날짜별 공고 묶음 수')}
 <div class="story">${series.map(o=>`<div><b>${o.n}</b><i data-size="height" data-unit="${72*o.n/high}px"></i><small>${o.x.slice(5)}</small></div>`).join('')}</div></section>`;
}
function feature(pick){
 const unique=pick.filter(special).sort((x,y)=>priority(y)-priority(x));
 function priority(j){return /실장|전문위원|시니어/.test(j.title)?5:j.role==='AI'?4:/PM|PO|팀장/.test(j.title)?3:1}
 const seen=new Set();
 const best=unique.filter(j=>{if(seen.has(j.code))return false;seen.add(j.code);return true}).slice(0,4);
 return `<section class="box spot"><div class="lineup"><h2>눈에 띄는 직무</h2>${b('spot','','대상 '+unique.length+'건 보기',show==='special')}</div>
 ${note('책임자, AI와 AX, 해외 사업, 특화 기술이 제목에 드러난 공고에서 회사별 한 건을 골랐습니다.')}
 <div class="focuslist">${best.map(j=>`<div><strong>${esc(cos[j.code].name)}</strong><span>${esc(j.career)}</span><p>${link(j.url,j.title)}</p></div>`).join('')||empty('선택한 범위에 해당 공고가 없습니다.')}</div></section>`;
}
function renderList(){
 const match={all:()=>true,known:j=>j.people>0,special,exp:j=>level(j)==='경력',entry:j=>/신입|인턴/.test(level(j)),mgr:j=>/실장|팀장|본부장|센터장|전문위원|총괄|PMO?|\bPO\b/.test(j.title),new:j=>j.event==='신규 후보',repeat:j=>j.event==='재등장 후보'};
 const rows=(subset||active).filter(j=>match[show](j)&&[cos[j.code].name,j.code,j.title,j.career,labels[j.role],j.note].join(' ').toLowerCase().includes(search.trim().toLowerCase())).sort((a,b)=>(b.start||'').localeCompare(a.start||''));
 const n=10, last=Math.max(0,Math.ceil(rows.length/n)-1);
 page=Math.min(page,last);
 const live=source==='live';
 $('results').innerHTML=`<div class="lineup pag"><span>${subset?esc(flowTarget(pin)?.title||'흐름도')+' / ':''}검색 결과 ${rows.length}건 ${subset?b('unflow','','전체 공고 보기',false):''}</span><div>${page>0?b('page',page-1,'이전'):''} ${page+1} / ${last+1} ${page<last?b('page',page+1,'다음'):''}</div></div>`+(rows.length?`<div class="tablewrap jobs"><table><thead><tr><th>기업</th><th>직무</th><th>공고 제목과 출처</th><th>경력 조건</th>${live?'<th>모집 인원</th>':''}<th>${source==='sample'?'조사 당시 표시':'등록 / 마감'}</th></tr></thead><tbody>
 ${rows.slice(n*page,n*(page+1)).map(j=>`<tr><th>${b('firm',j.code,esc(cos[j.code].name),company===j.code)}</th><td>${labels[j.role]}</td><td>${link(j.url,j.title)}${note(esc(j.note||j.event||''))}</td><td>${esc(j.career)}</td>${live?`<td>${j.people?j.people+'명':j.label==='조회 미완료'?'미확인':'미공개'}</td>`:''}<td>${esc(j.listed||((j.start||'—')+' / '+(j.end||'미정')))}</td></tr>`).join('')}</tbody></table></div>`:empty('조건에 맞는 공고가 없습니다.'));
}
function aux(d){
 let x=by((d.aux||[]).filter(inWindow),company);
 if(!x.length||role)return '';
 return `<section class="box"><h2>자소설닷컴 공채 후보</h2>${note('직무와 자회사 중복을 확인하기 전이며 위 집계와 분리했습니다.')}${x.map(j=>`<p>${esc(j.company)} ${link(j.url,j.title)} / ${esc(j.end)}<br>${esc(j.fields.join(', '))}</p>`).join('')}</section>`;
}
function renderRounds(){
 const name=cos[series].name;
 const arr=db.cohorts.filter(x=>x.company===name).sort((a,b)=>a.start.localeCompare(b.start));
 const x=arr.at(-1),prev=arr.at(-2),year=arr.findLast(v=>v.start.slice(0,4)!==x.start.slice(0,4));
 const y=comparison==='last'?prev:year;
 const a=x.fields.length,before=y.fields.length,d=a-before;
 const map=v=>v.fields.map(title=>({title,role:classify({title,cat:/영업|마케팅|Sales/.test(title)?'영업':/AI컨설|보안컨설|컨설턴트/.test(title)?'자문':/제품|기획/.test(title)?'기획':/QA|품질관리/.test(title)?'검증':/위협|보안분석|포렌식|분석 기술|취약점/.test(title)?'연구':/사무|HR|회계|인사|총무/.test(title)?'지원':/엔지니어|기술지원|아키텍트/.test(title)?'구축':/SRE|인프라|DevOps/.test(title)?'인프라':/개발|서버|백엔드|시스템|딥러닝/.test(title)?'개발':'기타'})}));
 const A=map(x),B=map(y);
 const max=Math.max(...categories.map(k=>Math.max(group(A,k).length,group(B,k).length)));
 const detail=v=>`<section class="box"><h2>${v.start} / ${v.fields.length}개</h2><p>${link(v.url,v.title)}</p><ol class="roundlist">${map(v).map(j=>`<li><span>${labels[j.role]}</span> ${esc(j.title)}</li>`).join('')}</ol></section>`;
 $('view').innerHTML=`<section class="box"><div class="lineup"><div class="segment">${['150900','053800'].map(k=>b('round',k,cos[k].name,k===series)).join('')}</div><div class="segment">${b('baseline','last','직전 회차',comparison==='last')}${b('baseline','year','전년 같은 시기',comparison==='year')}</div></div>
 <h2 class="roundhead">${name} 모집 직무 ${before}개 → ${a}개　${delta(d)}개 (${signed(+(100*d/before).toFixed(1))}%)</h2>
 <p>${name==='안랩'?'11월 본사 공채와 '+(comparison==='last'?'9월 신입 채용':'전년 11월 주니어 공채')+'를 비교합니다. 모집 대상과 OS별 세분 기준이 다릅니다.':'신입 공채에서 AI 컨설턴트는 올해 1~3차 모두 등장했습니다. 3차에는 서버 개발을 세 항목으로 나눴습니다.'} 지원 직무 칸 수의 변화이며 채용 인원 증감은 확인되지 않았습니다.</p>
 <div class="story">${arr.map(v=>`<div class="${x===v?'present':v===y?'past':''}"><b>${v.fields.length}</b><i data-size="height" data-unit="${v.fields.length*5}px"></i><small>${v.start.slice(2,7).replace('-','.')}</small></div>`).join('')}</div>
 </section>
 <section class="box"><h2>직무별 증감</h2>${note('지원 항목 기준 / '+y.start+' → '+x.start)}<div class="tablewrap"><table class="pairs"><thead><tr><th>직무</th><th>이전</th><th>최근</th><th>증감</th></tr></thead><tbody>${categories.map(k=>{const cur=group(A,k).length,old=group(B,k).length;return cur||old?`<tr><th>${labels[k]}</th><td><div class="countbar">${scale(old,max)}${old}</div></td><td><div class="countbar">${scale(cur,max)}${cur}</div></td><td>${delta(cur-old)}</td></tr>`:''}).join('')}</tbody></table></div></section>
 <div class="duo">${detail(y)}${detail(x)}</div>`;
}
function clear(){page=0;show='all';search=''}
function jump(){document.querySelector('.heading').scrollIntoView({block:'start'})}
$('reset').onclick=()=>{resetWindow();role='';company='';clear();render()};
$('hire').addEventListener('click',e=>{
 const el=e.target.closest('button[data-a]');if(!el)return;
 const {a,v}=el.dataset;
 if(a==='specify'||a==='cancelrange'){editing=a==='specify';render();if(editing)$('windowFrom').focus();return}
 if(a==='days'){recent=+v;editing=false;from=through='';refreshWindow();return}
 if(a==='dreset')resetWindow();
 if(a==='dirpage'){dirPage=+v;directory();return}
 if(a==='caselist'){caseOpen=!caseOpen;render();return}
 if(a==='after'){afterOnly=!afterOnly;resetDemandList();render();return}
 if(a==='directory'||a==='dirscope'){
   if(a==='directory')dirOpen=!dirOpen;else allStocks=v==='all';
   dirPage=0;dirText='';render();return;
 }
 if(a==='fromdir'){
   const match=x=>inWindow(x)&&ddata.listed.matches[x.org]===v,j=ddata.jobs.find(match)||ddata.pending.find(match);
   if(j){clearSize('all');dSector=j.sector;dOrg=j.org;dRole='';afterOnly=false;resetDemandList();render();jump()}return;
 }
 if(a==='dsize'){clearSize(v);dOrg='';resetDemandList();render();return}
 if(a==='budget'){dBudget(v);return}
 if(a==='dpage'){dPage=+v;dList();$('openings').scrollIntoView({block:'start'});return}
 if(a==='dall'){subset=null;pin='';paintFlow('');listScope();return}
 if(a==='dnew'){dNew=!dNew;dPage=0;el.setAttribute('aria-pressed',String(dNew));dList();return}
 if(['sector','dorg','dreset'].includes(a)){
   if(a==='dorg')dOrg=dOrg===v?'':v;
   else {dSector=v;dOrg='';dRole='';clearSize();afterOnly=false;caseOpen=false}
   resetDemandList();render();if(a==='dorg')jump();return;
 }
 if(a==='unflow'){pin='';subset=null;clear();$('kind').value='all';$('q').value='';paintFlow('');renderList();return}
 if(a==='stage'){
   flowStep=+v;
   $('flow').querySelector('.hdiagram').dataset.stage=v;
   $('flow').querySelectorAll('[data-a=stage]').forEach(k=>k.setAttribute('aria-pressed',String(k===el)));
   return;
 }
 if(a==='matrix'){matrix=v;$('cross').innerHTML=cross(market);applySizes();return}
 if(a==='column'){company='';role=v}
 if(a==='cell'){[company,role]=v.split('|')}
 if(a==='page'){page=+v;renderList();$('results').scrollIntoView({block:'center'});return}
 if(a==='spot'){show=show==='special'?'all':'special';page=0;search='';render();$('results').scrollIntoView({block:'start'});return}
 if(a==='mode'){editing=false;source=v;metric='ads';sort='ads';resetDemandList();if(['150900','053800'].includes(company))series=company}
 if(a==='clear'){company='';role=''}
 if(a==='firm'){company=company===v?'':v;if(el.closest('#cross'))role='';}
 if(a==='metric'){metric=v;clear();render();return}
 if(a==='role')role=role===v?'':v;
 if(a==='round')series=v;
 if(a==='baseline')comparison=v;
 clear();render();
 if(['firm','role','cell','column'].includes(a))jump();
});
$('hire').addEventListener('change',e=>{
 const v=e.target.value;
 switch(e.target.id){
 case 'dateKind':dateKind=v;refreshWindow();return;
 case 'industry':case 'exchange':case 'filing':case 'mincap':
  if(e.target.id==='industry')industry=v;
  if(e.target.id==='exchange')stockMarket=v;
  if(e.target.id==='filing')filingMode=v;
  if(e.target.id==='mincap')minCap=+v;
  dirPage=0;dirText='';dOrg='';allStocks=false;resetDemandList();break;
 case 'dorg':dOrg=v;resetDemandList();break;
 case 'drole':dRole=v;resetDemandList();break;
 case 'dperiod':lookback=+v;break;
 case 'firm':company=v;role='';break;
 case 'role':role=v;break;
 case 'kind':show=v;page=0;renderList();return;
 case 'day':chosenDay=v===last.day?'':v;break;
 case 'period':lookback=+v;break;
 case 'sort':sort=v;render();return;
 default:return;
 }clear();render();
});
$('hire').addEventListener('input',e=>{if(e.target.id==='dirq'){dirPage=0;dirText=e.target.value;directory();return}if(e.target.id==='dq'){dSearch=e.target.value;dPage=0;dList();return}if(e.target.id==='q'){search=e.target.value;page=0;renderList()}});
async function load(){
 try{
 const r=shared?null:await fetch('data/hiring.json',{cache:'no-store'});if(!shared&&!r.ok)throw Error('data');
 const raw=shared?JSON.stringify(shared.vendors):await r.text();$('warning').textContent='';
 if(raw===payloadHash)return;
 const next=JSON.parse(raw);if(!next.days.length||!next.companies.length)throw Error('empty');
 db=next;coList=db.companies.sort((a,b)=>a.name.localeCompare(b.name,'ko'));
 cos=Object.fromEntries(coList.map(c=>[c.code,c]));
 if(!Object.hasOwn(cos,company))company='';if(!Object.hasOwn(labels,role))role='';
 for(const d of db.days)d.jobs=d.jobs.map(norm);
 db.sample=db.sample.map(norm);db.examples=db.examples.map(norm);last=db.days.at(-1);
 render();payloadHash=raw;
 }catch(e){$('warning').textContent=payloadHash?'갱신이 지연되어 이전 자료를 표시합니다.':'채용 자료를 불러오지 못했습니다. 잠시 후 다시 시도합니다.';if(!payloadHash)$('asof').textContent='자료 확인 필요'}
}
import {relayUrl} from './lib/relay.js';
let shared=null;
async function getSnapshot(url){
 const r=await fetch(url,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8500)});
 if(!r.ok)throw Error('unavailable');
 return r.json();
}
async function refreshShared(){
 try{
  const meta=await getSnapshot('data/meta.json');
  if(!meta.live?.relayConfig)return;
  const address=relayUrl((await getSnapshot(meta.live.relayConfig)).url);
  if(!address)return;
  const pair=await getSnapshot(new URL('/hiring.json',address));
  if(!pair.vendors?.days?.length||!pair.demand?.complete||!pair.demand.news?.cases||pair.vendors.companies.length!==43)return;
  if(pair.vendors.days.at(-1).day<last.day||pair.demand.day<(ddata?.day||''))return;
  shared=pair;await load();await demandRefresh();
 }catch{/* Keep the dated Pages snapshot if the daily feed is offline. */}
}

load().then(demandRefresh).then(refreshShared);
setInterval(()=>{if(!document.hidden)refreshShared()},300000);
