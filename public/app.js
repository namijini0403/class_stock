const $=s=>document.querySelector(s);
const fmt=n=>Math.round(Number(n||0)).toLocaleString('ko-KR')+'원';
const fmtNum=n=>Number(n||0).toLocaleString('ko-KR');
function codeLabel(sOrCode){const s=typeof sOrCode==='string'?stockCache.get(sOrCode):sOrCode;return s?.code||String(sOrCode||'')}
function fxText(n){return Number(n||0).toLocaleString('ko-KR',{minimumFractionDigits:2,maximumFractionDigits:6})+'원'}
function usd(n){return '$'+Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4})}
function quoteTotal(p,qty){if(p?.usdMicros&&p?.fxMicros&&Number.isSafeInteger(qty)&&qty>=0)return Number((BigInt(p.usdMicros)*BigInt(p.fxMicros)*BigInt(qty)+500000000000n)/1000000000000n);return Number(p?.price||0)*qty}
function pricePrimary(p,value){return Number(value||p?.price)>0?(p?.usdMicros?`${usd(p.usdMicros/1e6)} · ${fmt(value||p.price)}`:fmt(value||p.price)):''}
function marketMatch(s,market){if(!market)return true;if(market==='KR')return s.market!=='US';return s.market===market}
function marketKo(market){return {US:'미국',KOSPI:'코스피',KOSDAQ:'코스닥',KONEX:'코넥스'}[String(market||'').trim().toUpperCase()]||'국내'}
function txPrice(t){return t.usdMicros?`${usd(t.usdMicros/1e6)} · ${fmt(t.price)} (환율 ${fxText(t.fxMicros/1e6)}, ${esc(t.fxAsOfDate)})`:fmt(t.price)}
let config=null,state=null,accessToken=null,refreshToken=localStorage.getItem('cs_refresh')||'',refreshPromise=null,studentInfo=null;
let sessionGeneration=0;
let liveQuoteBusy=false;
function personalQuotesEnabled(){return Boolean(config?.marketData?.realtime?.enabled)}
function renderPriceMode(){
  const live=config?.marketData?.realtime,enabled=personalQuotesEnabled();
  $('#marketMode').textContent=enabled?(live.configured?'KIS 개인 시세':'KIS 연결 준비 중'):'공식 지연 시세';
  $('#krPriceMode').textContent=enabled?'한국투자증권 KRX 시세를 사용해요. 실시간 수신 여부와 조회 시각을 종목별로 확인하세요.':'국내 시세는 실시간이 아닌 공식 일별 종가예요. 서버가 하루 1회 새 자료를 확인해요.';
  $('#krPriceDescription').textContent=enabled?`국내 현재가: KIS 개인 API · 화면은 5초마다 확인 · ${live.connected?'실시간 연결됨':'현재가 조회 / 실시간 연결 대기'}${live.error?' · '+live.error:''} · 일봉 차트와 시가총액 정렬은 공공데이터 일별 자료입니다.`:'국내 종목은 금융위원회 공공데이터의 공식 일별 시세를 사용합니다. 서버가 하루 1회 새 자료를 확인하며, 화면에 기준일을 표시합니다.';
  $('#portfolioPriceDescription').textContent=enabled?'마지막으로 확인한 KIS 현재가로 계산합니다. 종목별 수신·조회 시각을 확인하세요.':'현재 저장된 공식 지연 기준가격으로 계산한 평가금액입니다.';
  $('#settingsPriceSource').textContent=enabled?'국내 현재가: 한국투자증권 KIS 개인 API · KRX 기준 · 본인 계정 전용':'금융위원회 주식시세정보 공공데이터를 사용합니다. 화면의 기준일을 확인한 뒤 거래합니다.';
  $('#settingsPriceDescription').textContent=enabled?'실제 증권계좌 주문 없이 시세만 조회합니다. 일봉 차트는 금융위원회 일별 자료를 사용합니다.':'공공데이터는 장중 실시간 시세가 아니라 공식 일별 자료이며, 서버가 하루 1회 새 자료를 확인합니다.';
}
function acceptStudentState(next){
  if(!next)return false;
  if(state&&(state.accountId!==next.accountId||Number(next.version||0)<Number(state.version||0)))return false;
  state=next;return true;
}
let stockCache=new Map(),priceMap=new Map(),displayedStocks=[],searchOffset=0,searchTotal=0,searchFetchId=0,selectedCode=null,tradeSide='BUY',searchTimer=null,pollTimer=null,quoteTimer=null,installPrompt=null;
const DAILY_CHART_CACHE_LIMIT=8,DAILY_CHART_CLIENT_CACHE_MS=10*60*1000;
let dailyChartBars=[],dailyChartMeta=null,dailyChartRangePeriod='1m',dailyChartFetchId=0,dailyChartResizeTimer=null,dailyChartLoading=false,tradeDialogGeneration=0;
const dailyChartCache=new Map(),dailyChartPipelines=new Map(),dailyChartPending=new Map();

function toast(msg){const el=$('#toast');el.textContent=msg;el.classList.add('show');clearTimeout(el.t);el.t=setTimeout(()=>el.classList.remove('show'),2600)}
function esc(s){return String(s??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]))}
function changeClass(v){return v>0?'up':v<0?'down':'flat'}
function changeText(p){if(!p||!p.price)return '기준가격 없음';const x=Number(p.changeRate||0);return `${x>0?'+':''}${x.toFixed(2)}%`}
function dateKo(v){if(!v)return'';const m=String(v).match(/^(\d{4})-(\d{2})-(\d{2})$/);return m?`${m[1]}.${m[2]}.${m[3]}`:String(v)}
function renderKrMarketSession(){
  const session=KrMarketSession.status();
  if($('#krSessionStatus').textContent!==session.message)$('#krSessionStatus').textContent=session.message;
  $('#krSessionStatus').dataset.state=session.state;
  $('#krSessionHours').textContent=`한국 정규장 ${session.hours}${session.scheduleLabel?` · ${session.scheduleLabel}`:''} · 시간외·대체거래소 제외`;
  const detail=$('#tradeMarketSession'),domestic=selectedCode&&!selectedCode.startsWith('US:');
  detail.classList.toggle('hidden',!domestic);
  const message=domestic?`${session.message} ${personalQuotesEnabled()?'KRX 시세의 수신·조회 시각을 확인하세요. 장외에는 마지막 체결가가 표시될 수 있어요.':'표시 가격은 실시간이 아닌 공식 일별 종가예요.'} 이 앱의 모의 매매는 장 운영시간 외에도 가능해요.`:'';
  if(detail.textContent!==message)detail.textContent=message;
}
function sourceText(p){if(!p)return'기준가격 조회 전';const src=p.sourceLabel||(p.source==='PUBLIC_DATA_KR'?'금융위원회 공공데이터':'기준가격 없음');return `${src}${p.asOfDate?` · 기준일 ${dateKo(p.asOfDate)}`:''}${p.source==='KIS_KR'?` · ${p.quoteTime?'체결 '+p.quoteTime+' · ':''}확인 ${new Date(p.updatedAt).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour12:false})} (한국시간)`:''}${p.fxMicros?` · 환율 ${fxText(p.fxMicros/1e6)} (${dateKo(p.fxAsOfDate)}) · 원화 모의 거래`:''}${p.stale?' · 시세 확인 실패 / 거래 중지':''}`}

async function api(url,opt={},_retried=false){
  const generation=sessionGeneration;
  const headers={'Content-Type':'application/json',...(opt.headers||{})};
  if(accessToken)headers.Authorization=`Bearer ${accessToken}`;
  const r=await fetch(url,{...opt,headers});
  const d=await r.json().catch(()=>({}));
  if(generation!==sessionGeneration)throw new Error('로그인 계정이 변경되어 이전 요청을 취소했습니다.');
  if(r.status===401){
    const refreshed=!_retried&&await tryRefresh();
    if(generation!==sessionGeneration)throw new Error('로그인 계정이 변경되어 이전 요청을 취소했습니다.');
    if(refreshed)return api(url,opt,true);
    logout();
    throw new Error(d.error||'다시 로그인해 주세요.');
  }
  if(!r.ok)throw new Error(d.error||`HTTP ${r.status}`);
  return d;
}
function tryRefresh(){
  if(refreshPromise)return refreshPromise;
  const tokenAtStart=refreshToken;
  const generation=sessionGeneration;
  if(!tokenAtStart)return Promise.resolve(false);
  const task=(async()=>{try{
    const r=await fetch('/api/auth/refresh',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({refreshToken:tokenAtStart})});
    const d=await r.json().catch(()=>({}));
    if(generation!==sessionGeneration||refreshToken!==tokenAtStart)return false;
    if(r.status===401||r.status===403)return false;
    if(!r.ok||!d.accessToken)throw new Error('로그인 서버 연결이 원활하지 않습니다. 잠시 후 다시 시도하세요.');
    accessToken=d.accessToken;
    if(d.refreshToken){refreshToken=d.refreshToken;localStorage.setItem('cs_refresh',refreshToken)}
    return true;
  }catch(e){throw new Error(e.message||'로그인 서버 연결을 확인하세요.')}})();
  const pending=task.finally(()=>{if(refreshPromise===pending)refreshPromise=null});
  refreshPromise=pending;
  return refreshPromise;
}

function holdingPrice(code,h){if(['DELISTED','REMOVED'].includes(h?.status))return Number(h.valuationPrice||0);const p=priceMap.get(code);return p&&Number.isFinite(Number(p.price))?Number(p.price):Number(h.avgPrice||0)}
function holdingValue(code,h){const p=priceMap.get(code);return p?.usdMicros?quoteTotal(p,Number(h.qty||0)):holdingPrice(code,h)*Number(h.qty||0)}
function calcPortfolio(){if(!state)return{value:0,unrealized:0,total:0};let value=0,unrealized=0;for(const [code,h] of Object.entries(state.holdings||{})){const now=holdingPrice(code,h);const hv=holdingValue(code,h);value+=hv;unrealized+=hv-Number(h.avgPrice||0)*Number(h.qty||0)}return{value,unrealized,total:Number(state.cash||0)+value}}
function renderStats(){if(!state)return;const s=state,c=calcPortfolio(),capital=Number(s.initialCash||0)+Number(s.teacherNetAdjustments||0)+Number(s.journalRewardTotal||0),rate=capital>0?(c.total-capital)/capital*100:0;$('#profileName').textContent=studentInfo?.nickname||s.name||'-';$('#profileClass').textContent=studentInfo?.className||studentInfo?.classCode||'-';$('#cash').textContent=fmt(s.cash);$('#totalAsset').textContent=fmt(c.total);$('#totalRate').textContent=`${rate>=0?'+':''}${rate.toFixed(2)}%`;$('#totalRate').className=`asset-rate ${changeClass(rate)}`;$('#unrealized').textContent=`${c.unrealized>=0?'+':''}${fmt(c.unrealized)}`;$('#unrealized').className=changeClass(c.unrealized);$('#realized').textContent=`실현 ${Number(s.realizedPnl||0)>=0?'+':''}${fmt(s.realizedPnl)} · 수수료 ${fmt(s.totalFees||0)}`;const tn=Number(s.teacherNetAdjustments||0);$('#teacherNet').textContent=`교사 지급·차감 ${tn>=0?'+':''}${fmt(tn)} · 학습 보상 ${fmt(s.journalRewardTotal||0)}`;const info=$('#accountInfo');if(info)info.innerHTML=`학급 <b>${esc(studentInfo?.className||studentInfo?.classCode||'-')}</b> (${esc(studentInfo?.classCode||'-')})<br>닉네임 <b>${esc(studentInfo?.nickname||'-')}</b>`}
function stockCard(s){
  stockCache.set(s.code,s);const p=priceMap.get(s.code),blocked=Boolean(s.tradeBlockedReason)||s.active===false||s.tradingHalt||s.liquidation,status=s.active===false?'상장목록 제외':s.tradingHalt?'거래정지':s.liquidation?'정리매매':s.tradeBlockedReason?'거래 제한':'';
  const primary=p?.price?pricePrimary(p):blocked?'거래 불가':'클릭해 시세 확인';
  const change=p?.price?(p.usdMicros?`${changeText(p)} (달러 기준)`: `${changeText(p)} · ${Number(p.change||0)>=0?'+':''}${fmt(p.change)}`):'검색 가능한 상장 종목';
  return `<button type="button" class="stock-card ${blocked?'stock-blocked':''}" data-code="${esc(s.code)}"><div class="stock-head"><div><div class="stock-name">${esc(s.name)} ${status?`<span class="status-badge">${status}</span>`:''}</div><div class="stock-code">${esc(codeLabel(s))}</div></div><div class="stock-sector">${esc(marketKo(s.market))}</div></div><div class="stock-price">${primary}</div><div class="change ${changeClass(p?.changeRate||0)}">${status||change}</div><div class="stock-foot"><span>${esc(sourceText(p))}${s.marketCap?` · 시가총액 ${(s.marketCap/1e8).toLocaleString('ko-KR',{maximumFractionDigits:1})}억원 (${esc(dateKo(s.marketCapAsOfDate))})`:''}</span><span>${p?.delayed?'지연 데이터':''}</span></div></button>`
}
function renderMarket(){$('#searchMore').classList.toggle('hidden',displayedStocks.length>=searchTotal);if(!displayedStocks.length){$('#stockGrid').innerHTML='<div class="card empty-card">검색 결과가 없습니다.</div>';return}$('#stockGrid').innerHTML=displayedStocks.map(stockCard).join('');document.querySelectorAll('.stock-card').forEach(x=>x.onclick=()=>openTrade(x.dataset.code));$('#searchMore').classList.toggle('hidden',displayedStocks.length>=searchTotal)}
async function searchStocks(reset=true){
  const q=$('#search').value.trim(),market=$('#marketFilter').value,sort=$('#stockSort').value||'name',fetchId=++searchFetchId;
  if(reset){searchOffset=0;displayedStocks=[]}
  const d=await api(`/api/stocks?q=${encodeURIComponent(q)}&market=${encodeURIComponent(market)}&sort=${encodeURIComponent(sort)}&limit=40&offset=${searchOffset}`);
  if(fetchId!==searchFetchId)return;
  for(const stock of d.items)stockCache.set(stock.code,stock);
  displayedStocks.push(...d.items);searchOffset=displayedStocks.length;searchTotal=d.total;renderMarket();
  $('#priceStatus').textContent=`${q?'검색 결과':'전체 종목'} ${d.total.toLocaleString()}개 중 ${displayedStocks.length.toLocaleString()}개 표시 · ${sort==='cap-asc'?'시가총액 작은 순':sort==='cap-desc'?'시가총액 큰 순':'이름 가나다순'}`;
  $('#browseHint').textContent=sort==='name'?'이름을 몰라도 둘러볼 수 있어요. 아래 더 보기로 다음 종목을 확인하세요.':`국내 시가총액 확인 ${Number(d.knownMarketCaps||0).toLocaleString()}종목 · 자료가 없는 종목은 뒤에 표시합니다. 우선주도 포함하며, 주가가 낮은 순과는 달라요.`;
  refreshQuotes(d.items.map(x=>x.code));
}

async function refreshQuotes(codes){
  codes=[...new Set(codes.filter(Boolean))].slice(0,40);if(!codes.length||(personalQuotesEnabled()&&!accessToken))return;
  const generation=sessionGeneration;
  try{
    const d=await api(`/api/quotes?codes=${encodeURIComponent(codes.join(','))}`);
    if(d.marketData){config.marketData=d.marketData;renderPriceMode()}
    for(const p of d.quotes||[]){if(!p)continue;if(!p.error)priceMap.set(p.code,p);else if(personalQuotesEnabled())priceMap.set(p.code,{...priceMap.get(p.code),code:p.code,stale:true,error:p.error})}
    renderStats();renderHome();renderMarket();renderPortfolio();renderLiveTradePrice();
  }catch(e){
    if(generation!==sessionGeneration)return;
    if(personalQuotesEnabled()){for(const code of codes)priceMap.set(code,{...priceMap.get(code),code,stale:true,error:e.message});renderLiveTradePrice();renderMarket();}
    console.warn(e.message);
  }
}
function renderLiveTradePrice(){
  if(!personalQuotesEnabled()||!selectedCode||selectedCode.startsWith('US:')||!$('#tradeDialog').open)return;
  const p=priceMap.get(selectedCode);if(!p)return;
  const reason=blockReason(stockCache.get(selectedCode),state?.holdings?.[selectedCode])||(p.tradingHalt?'현재 거래정지 종목입니다.':'')||(p.stale||p.error?p.error||'새 시세를 확인하지 못했습니다.':'');
  $('#tradePrice').textContent=p.price?pricePrimary(p):'현재가 확인 중';$('#tradeSource').textContent=sourceText(p);
  $('#tradeChange').textContent=changeText(p);$('#tradeChange').className=changeClass(p.changeRate);
  $('#tradeStatus').textContent=reason;$('#tradeStatus').classList.toggle('hidden',!reason);
  $('#tradeSubmit').disabled=Boolean(reason)||!(p.price>0);updateEstimate();
}
async function refreshLiveQuotes(){
  if(liveQuoteBusy||!state||document.hidden)return;liveQuoteBusy=true;
  try{await refreshQuotes([selectedCode,...Object.keys(state.holdings||{}),...displayedStocks.map(s=>s.code),...(config.popular||[]).map(s=>s.code)])}finally{liveQuoteBusy=false}
}
async function ensureStockInfo(codes){const missing=[...new Set(codes)].filter(c=>!stockCache.has(c));if(!missing.length)return;try{const d=await api(`/api/stocks/by-codes?codes=${encodeURIComponent(missing.join(','))}`);for(const x of d.items||[])stockCache.set(x.code,x)}catch{}}
function renderHome(){
  if(!state)return;
  const holdings=Object.entries(state.holdings||{}).slice(0,4),hEl=$('#homeHoldings');
  if(hEl){hEl.innerHTML=holdings.length?holdings.map(([code,h])=>{const p=priceMap.get(code),st=stockCache.get(code),now=holdingPrice(code,h),pnl=holdingValue(code,h)-Number(h.avgPrice||0)*Number(h.qty||0),rate=Number(h.avgPrice||0)>0?(now-Number(h.avgPrice||0))/Number(h.avgPrice)*100:0,blocked=!st||(h.status&&h.status!=='ACTIVE');const cur=blocked?'거래 불가':p?.price?pricePrimary(p,now):'시세 확인';return`<button type="button" class="compact-row home-stock" data-code="${esc(code)}"><div class="compact-main"><strong>${esc(h.name||st?.name||code)}</strong><small>${fmtNum(h.qty)}주 · ${esc(codeLabel(st||code))} · 평균 ${fmt(h.avgPrice)}</small></div><div class="compact-side"><strong>${cur}</strong><small class="${changeClass(pnl)}">${rate>=0?'+':''}${rate.toFixed(2)}%</small></div></button>`}).join(''):'<div class="compact-empty">아직 보유한 주식이 없습니다.</div>';hEl.querySelectorAll('.home-stock').forEach(x=>x.onclick=()=>openTrade(x.dataset.code));}
  const mEl=$('#homeMarketList'),popular=(config?.popular||[]).slice(0,7);if(mEl){mEl.innerHTML=popular.map(st=>{const p=priceMap.get(st.code);return`<button type="button" class="compact-row home-stock" data-code="${esc(st.code)}"><div class="compact-main"><strong>${esc(st.name)}</strong><small>${esc(marketKo(st.market))} · ${esc(codeLabel(st))}</small></div><div class="compact-side"><strong>${p?.price?pricePrimary(p):'시세 확인'}</strong><small class="${changeClass(p?.changeRate||0)}">${p?.price?changeText(p):'종목 상세'}</small></div></button>`}).join('');mEl.querySelectorAll('.home-stock').forEach(x=>x.onclick=()=>openTrade(x.dataset.code));}
}
async function renderPortfolio(){if(!state)return;const entries=Object.entries(state.holdings||{});if(!entries.length){$('#portfolioList').innerHTML='<div class="card empty-card">아직 보유한 주식이 없습니다.</div>';return}await ensureStockInfo(entries.map(x=>x[0]));$('#portfolioList').innerHTML=entries.map(([code,h])=>{const p=priceMap.get(code),s=stockCache.get(code),now=holdingPrice(code,h),pnl=holdingValue(code,h)-Number(h.avgPrice||0)*Number(h.qty||0),rate=h.avgPrice?(now-h.avgPrice)/h.avgPrice*100:0,status=h.status&&h.status!=='ACTIVE'?h.status:(!s||s.active===false?'REMOVED':s.tradingHalt?'HALTED':s.liquidation?'LIQUIDATION':'ACTIVE'),statusKo={HALTED:'거래정지',DELISTED:'상장폐지',REMOVED:'국내 거래대상 제외',LIQUIDATION:'정리매매'}[status]||'',blocked=status!=='ACTIVE';const cur=blocked?(h.valuationPrice?fmt(h.valuationPrice):'거래 불가'):p?.price?pricePrimary(p,now):'갱신 필요';return`<div class="portfolio-item ${blocked?'portfolio-blocked':''}"><div><strong>${esc(h.name||s?.name||code)}</strong>${statusKo?` <span class="status-badge">${statusKo}</span>`:''}<span class="label">${esc(codeLabel(s||code))} · ${esc(marketKo(s?.market))}</span></div><div><span class="label">보유</span><strong>${fmtNum(h.qty)}주</strong></div><div><span class="label">평균매수가</span><strong>${fmt(h.avgPrice)}</strong></div><div><span class="label">현재가</span><strong>${cur}</strong></div><div><span class="label">평가손익</span><strong class="${changeClass(pnl)}">${pnl>=0?'+':''}${fmt(pnl)} (${rate>=0?'+':''}${rate.toFixed(2)}%)</strong></div><button class="secondary p-trade" data-code="${esc(code)}" ${blocked?'disabled':''}>${blocked?'거래 불가':'거래'}</button></div>`}).join('');document.querySelectorAll('.p-trade:not([disabled])').forEach(b=>b.onclick=()=>openTrade(b.dataset.code))}
function journalMarkup(t){const j=t.journal;if(!j)return '';return '<div class="journal-record"><b>학습 보상 +'+fmt(j.reward)+'</b><br>회사: '+esc(j.company)+'<br>매수 이유: '+esc(j.reason)+'<br><small>'+esc(j.feedback)+'</small></div>'}
function renderHistory(){if(!state)return;const tx=state.transactions||[];$('#historyBody').innerHTML=tx.length?tx.map(t=>{if(t.type==='TEACHER'){const a=Number(t.signedAmount||0);return`<tr><td>${new Date(t.at).toLocaleString('ko-KR')}</td><td><b>교사 지급·차감</b><br><small>${esc(t.teacherName||'교사')}</small></td><td class="${a>=0?'up':'down'}"><b>${a>=0?'지급':'차감'}</b></td><td>-</td><td>-</td><td class="${a>=0?'up':'down'}"><b>${a>=0?'+':''}${fmt(a)}</b></td><td><span class="history-note">${esc(t.reason||'-')}</span></td></tr>`}if(t.type==='CORPORATE'){const a=Number(t.signedAmount||0);return`<tr><td>${new Date(t.at).toLocaleString('ko-KR')}</td><td><b>${esc(t.name||t.code)}</b><br><small>${esc(t.code||'')}${t.newCode&&t.newCode!==t.code?` → ${esc(t.newCode)}`:''}</small></td><td><b>기업행동</b><br><small>${esc(t.side||'')}</small></td><td>${t.qty?`${fmtNum(t.qty)}주`:'-'}</td><td>-</td><td>${a?`${a>=0?'+':''}${fmt(a)}`:'-'}</td><td><span class="history-note">${esc(t.reason||t.detail||'-')}</span></td></tr>`}const memo=t.comment?esc(t.comment):'<span class="muted">메모 없음</span>',fee=Number(t.fee||0);return`<tr><td>${new Date(t.at).toLocaleString('ko-KR')}</td><td><b>${esc(t.name||t.code)}</b><br><small>${esc(t.code||'')}</small></td><td class="${t.side==='BUY'?'up':'down'}"><b>${t.side==='BUY'?'매수':'매도'}</b></td><td>${fmtNum(t.qty)}주</td><td>${txPrice(t)}${t.quoteAsOfDate?`<br><small>기준일 ${esc(dateKo(t.quoteAsOfDate))}</small>`:''}</td><td>${fmt(t.amount)}${fee?`<br><small>수수료 ${fmt(fee)}</small>`:''}</td><td><span class="history-note">${memo}</span>${journalMarkup(t)}<br><button class="mini-note edit-comment" data-id="${esc(t.id)}">메모 ${t.comment?'수정':'남기기'}</button></td></tr>`}).join(''):'<tr><td colspan="7" class="table-empty-cell">기록이 없습니다.</td></tr>';document.querySelectorAll('.edit-comment').forEach(b=>b.onclick=()=>editTradeComment(b.dataset.id))}
function renderHistoryCards(){if(!state||!$('#historyCards'))return;const tx=state.transactions||[];$('#historyCards').innerHTML=tx.length?tx.map(t=>{if(t.type==='TEACHER'){const a=Number(t.signedAmount||0);return`<article class="history-card"><div class="history-card-top"><div><div class="history-card-title">교사 지급·차감</div><div class="history-card-meta">${new Date(t.at).toLocaleString('ko-KR')} · ${esc(t.teacherName||'교사')}</div></div><div class="history-card-amount ${a>=0?'up':'down'}">${a>=0?'+':''}${fmt(a)}</div></div><div class="history-card-note">${esc(t.reason||'-')}</div></article>`}if(t.type==='CORPORATE'){const a=Number(t.signedAmount||0);return`<article class="history-card"><div class="history-card-top"><div><div class="history-card-title">${esc(t.name||t.code)} · 기업행동</div><div class="history-card-meta">${new Date(t.at).toLocaleString('ko-KR')} · ${esc(t.side||'')}</div></div><div class="history-card-amount">${a?`${a>=0?'+':''}${fmt(a)}`:'-'}</div></div><div class="history-card-note">${esc(t.reason||t.detail||'-')}</div></article>`}const amount=Number(t.amount||0),memo=t.comment?esc(t.comment):'메모 없음';return`<article class="history-card"><div class="history-card-top"><div><div class="history-card-title">${esc(t.name||t.code)} · ${t.side==='BUY'?'매수':'매도'}</div><div class="history-card-meta">${new Date(t.at).toLocaleString('ko-KR')} · ${fmtNum(t.qty)}주 × ${txPrice(t)}</div></div><div class="history-card-amount ${t.side==='BUY'?'up':'down'}">${fmt(amount)}</div></div><div class="history-card-note">${memo}${journalMarkup(t)}${Number(t.fee||0)?` · 수수료 ${fmt(t.fee)}`:''}<br><button class="mini-note edit-comment-mobile" data-id="${esc(t.id)}">메모 ${t.comment?'수정':'남기기'}</button></div></article>`}).join(''):'<div class="compact-empty">기록이 없습니다.</div>';document.querySelectorAll('.edit-comment-mobile').forEach(b=>b.onclick=()=>editTradeComment(b.dataset.id))}
async function editTradeComment(id){if(!state)return;const tx=(state.transactions||[]).find(t=>t.id===id&&t.type==='TRADE');if(!tx)return toast('거래 기록을 찾을 수 없습니다.');const value=prompt('이 거래에 남길 짧은 메모를 입력하세요. (최대 80자)\n빈칸으로 저장하면 메모가 삭제됩니다.',tx.comment||'');if(value===null)return;try{const d=await api('/api/transaction/comment',{method:'POST',body:JSON.stringify({transactionId:id,comment:value.slice(0,80)})});acceptStudentState(d.state);renderHistory();renderHistoryCards();toast('거래 메모를 저장했습니다.')}catch(e){toast(e.message)}}
function renderAll(){renderStats();renderHome();renderMarket();renderPortfolio();renderHistory();renderHistoryCards()}

function loadCsLogin(){
  try{
    const raw=localStorage.getItem('cs_login');
    if(!raw)return null;
    const info=JSON.parse(raw);
    if(info&&info.at&&Date.now()-info.at<10*24*3600*1000)return info;
  }catch{}
  return null;
}
function prefillLogin(){
  const info=loadCsLogin();
  if(info){
    if(info.classCode&&$('#classCode'))$('#classCode').value=info.classCode;
    if(info.nickname&&$('#nickname'))$('#nickname').value=info.nickname;
  }
  $('#app').classList.add('hidden');
  $('#welcome').classList.remove('hidden');
}
function showApp(){$('#welcome').classList.add('hidden');$('#app').classList.remove('hidden');renderAll();const refresh=personalQuotesEnabled()?refreshLiveQuotes:refreshHeldQuotes;refresh();clearInterval(quoteTimer);quoteTimer=setInterval(refresh,personalQuotesEnabled()?5000:300000);startPolling()}
function logout(){sessionGeneration++;refreshPromise=null;const dialog=$('#tradeDialog');if(dialog?.open)dialog.close();tradeDialogGeneration++;dailyChartFetchId++;accessToken=null;refreshToken='';localStorage.removeItem('cs_refresh');state=null;studentInfo=null;selectedCode=null;priceMap.clear();clearInterval(pollTimer);clearInterval(quoteTimer);prefillLogin()}
function startPolling(){clearInterval(pollTimer);pollTimer=setInterval(()=>{if(state)refreshMe().catch(e=>console.warn(e.message))},20000)}
async function refreshMe(){const d=await api('/api/me');if(!acceptStudentState(d.state))return;studentInfo={...studentInfo,classCode:d.classCode,nickname:d.nickname};if(d.appliedActions?.some(a=>a.affected))toast('기업행동이 반영되었습니다.');renderAll()}
async function refreshHeldQuotes(){if(!state)return;const codes=Object.keys(state.holdings||{});if(!$('#search').value.trim())codes.push(...(config.popular||[]).map(x=>x.code));await refreshQuotes(codes)}

async function join(){
  if($('#joinBtn').disabled)return;
  const classCode=$('#classCode').value.normalize('NFKC').trim().toUpperCase();
  const nickname=$('#nickname').value.normalize('NFC').trim();
  const pin=$('#pin').value.normalize('NFKC').trim();
  if(!/^[A-Z0-9]{3,8}$/.test(classCode))return toast('학급 코드를 확인하세요. (영문 대문자·숫자 3~8자)');
  if(!nickname)return toast('닉네임을 입력하세요.');
  if(/\d{3,}/.test(nickname))return toast('닉네임에 3자리 이상 연속 숫자를 넣을 수 없어요. (개인정보 보호)');
  if(!/^\d{4}$/.test(pin))return toast('PIN은 숫자 4자리입니다.');
  sessionGeneration++;refreshPromise=null;
  const btn=$('#joinBtn');btn.disabled=true;btn.textContent='확인 중...';
  try{
    const d=await api('/api/auth/join',{method:'POST',body:JSON.stringify({classCode,nickname,pin})});
    accessToken=d.accessToken;refreshToken=d.refreshToken;localStorage.setItem('cs_refresh',refreshToken);
    state=d.state;studentInfo={classCode:d.classCode,className:d.className,nickname:d.nickname};
    localStorage.setItem('cs_login',JSON.stringify({classCode:d.classCode,className:d.className,nickname:d.nickname,at:Date.now()}));
    showApp();
    toast(`${d.nickname}님, 환영합니다.`);
  }catch(e){toast(e.message)}
  finally{btn.disabled=false;btn.textContent='시작하기'}
}

async function fetchQuoteUntilReady(code){const d=await api(`/api/quotes?codes=${encodeURIComponent(code)}`);const p=d.quotes?.[0];if(p?.error)throw new Error(p.error);if(p)priceMap.set(code,p);return p||priceMap.get(code)}

const SVG_NS='http://www.w3.org/2000/svg';
function svgNode(name,attributes={},textValue=''){
  const node=document.createElementNS(SVG_NS,name);
  for(const [key,value] of Object.entries(attributes))node.setAttribute(key,String(value));
  if(textValue!=='')node.textContent=String(textValue);
  return node;
}
function chartDate(v){return dateKo(v)}
function chartVolume(v){const n=Math.max(0,Number(v||0));if(n>=100000000)return`${(n/100000000).toFixed(n>=1000000000?0:1)}억`;if(n>=10000)return`${(n/10000).toFixed(n>=100000?0:1)}만`;return Math.round(n).toLocaleString('ko-KR')}
function chartUpdatedAt(v){if(!v)return'';const n=Number(v);if(Number.isFinite(n)&&n<=0)return'';const d=new Date(Number.isFinite(n)?n:v);return Number.isFinite(d.getTime())?d.toLocaleString('ko-KR'):''}
function dailyChartPeriodSpec(period=dailyChartRangePeriod){return window.DailyChart?.periodSpec(period)||null}
function chartAxisDate(value){return window.DailyChart?.formatDateTick(value,dailyChartRangePeriod)||String(value||'')}
function revealDailyChartRange(button){if(button&&typeof button.scrollIntoView==='function')setTimeout(()=>{if($('#tradeDialog')?.open)button.scrollIntoView({block:'nearest',inline:'nearest'})},0)}
function updateDailyChartRangeButtons(reveal=false){document.querySelectorAll('.daily-chart-range').forEach(button=>{const active=button.dataset.chartPeriod===dailyChartRangePeriod;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));if(active&&reveal)revealDailyChartRange(button)})}
function showDailyChartMessage(kind,message){const status=$('#dailyChartState'),figure=$('#dailyChartFigure'),panel=$('.daily-chart-panel');dailyChartLoading=kind==='loading';status.textContent=message;status.className=`daily-chart-state ${kind||''}`.trim();figure.classList.add('hidden');panel?.setAttribute('aria-busy',String(dailyChartLoading))}
function resetDailyChart(){dailyChartBars=[];dailyChartMeta=null;dailyChartRangePeriod='1m';updateDailyChartRangeButtons(true);$('#dailyChartSvg').replaceChildren();$('#dailyChartAggregation').textContent='';$('#dailyChartSummary').textContent='';$('#dailyChartMeta').textContent='';$('#dailyChartMeta').className='daily-chart-meta';showDailyChartMessage('loading','1개월 일봉을 불러오는 중...')}
function getDailyChartCache(code){const entry=dailyChartCache.get(code);if(!entry)return null;if(Date.now()-entry.loadedAt>DAILY_CHART_CLIENT_CACHE_MS){dailyChartCache.delete(code);return null}dailyChartCache.delete(code);dailyChartCache.set(code,entry);return entry}
function rememberDailyChartCache(code,entry){dailyChartCache.delete(code);dailyChartCache.set(code,entry);while(dailyChartCache.size>DAILY_CHART_CACHE_LIMIT)dailyChartCache.delete(dailyChartCache.keys().next().value);return entry}
function ensureDailyChartData(code,period){
  const chart=window.DailyChart,spec=chart?.periodSpec(period);
  if(!chart||!spec)return Promise.reject(new Error('차트 조회 기간이 올바르지 않습니다.'));
  const cached=getDailyChartCache(code);if(cached&&cached.coverageMonths>=spec.months)return Promise.resolve(cached);
  const pending=dailyChartPending.get(code)||[],covering=pending.find(item=>item.months>=spec.months);
  if(covering)return covering.promise;
  const previous=dailyChartPipelines.get(code)||Promise.resolve();
  const task=previous.catch(()=>{}).then(async()=>{
    const latest=getDailyChartCache(code);if(latest&&latest.coverageMonths>=spec.months)return latest;
    const data=await api(`/api/chart?code=${encodeURIComponent(code)}&period=${encodeURIComponent(period)}`);
    if(String(data?.code||'')!==String(code))throw new Error('차트 종목이 일치하지 않습니다.');
    if(String(data?.period||'')!==period||Number(data?.months)!==spec.months)throw new Error('차트 조회 기간 응답이 일치하지 않습니다.');
    const expectedStart=chart.rangeStartForPeriod(data?.rangeEnd,period);
    if(data?.periodBasis!=='calendar-period'||!expectedStart||String(data?.requestedRangeStart||'')!==expectedStart)throw new Error('차트 달력 범위 응답이 올바르지 않습니다.');
    return rememberDailyChartCache(code,{bars:chart.normalizeBars(data?.bars),meta:data,coverageMonths:chart.reusableCoverageMonths(data,period),loadedAt:Date.now()});
  });
  const record={months:spec.months,promise:task};pending.push(record);dailyChartPending.set(code,pending);dailyChartPipelines.set(code,task);
  task.finally(()=>{const rest=(dailyChartPending.get(code)||[]).filter(item=>item!==record);if(rest.length)dailyChartPending.set(code,rest);else dailyChartPending.delete(code);if(dailyChartPipelines.get(code)===task)dailyChartPipelines.delete(code)}).catch(()=>{});
  return task;
}
function chartMoney(n){return dailyChartMeta?.currency==='USD'?usd(n):fmt(n)}
function dailyChartSummaryText(summary){if(!summary)return'';const label=dailyChartPeriodSpec()?.label||dailyChartRangePeriod,direction=summary.change>0?'상승':summary.change<0?'하락':'보합',sign=summary.change>0?'+':'';return `${label} · 실제 ${chartDate(summary.firstDate)}~${chartDate(summary.lastDate)} · 거래일 ${summary.count}개 · ${chartMoney(summary.firstClose)}에서 ${chartMoney(summary.lastClose)}으로 ${direction} ${sign}${chartMoney(summary.change)} (${sign}${summary.changeRate.toFixed(2)}%) · 최고 ${chartMoney(summary.highest)} · 최저 ${chartMoney(summary.lowest)}`}
function showDailyChartEmpty(message='선택한 기간에 표시할 일봉 자료가 없습니다. 신규 상장·거래 이력 또는 공공데이터 제공 범위를 확인해 주세요.'){
  const source=dailyChartMeta?.sourceLabel||'금융위원회 주식시세정보 공공데이터',checked=chartUpdatedAt(dailyChartMeta?.updatedAt),stale=Boolean(dailyChartMeta?.stale),partial=Boolean(dailyChartMeta?.partial),coverageStart=String(dailyChartMeta?.coverageStart||''),responseLabel=dailyChartPeriodSpec(dailyChartMeta?.period)?.label||dailyChartMeta?.period||'';
  $('#dailyChartSvg').replaceChildren();$('#dailyChartAggregation').textContent='';$('#dailyChartSummary').textContent='';
  $('#dailyChartMeta').textContent=`${source}${checked?` · 서버 확인 ${checked}`:''}${partial?` · 서버의 ${responseLabel?`${responseLabel} `:''}조회가 부분 응답${coverageStart?` (서버 보유 범위 시작 ${chartDate(coverageStart)})`:''}`:''}${stale?' · 새 자료 확인 실패로 마지막 정상 자료 확인':''} · 현재 표시 가능한 일봉 없음`;
  $('#dailyChartMeta').className=`daily-chart-meta${stale||partial?' stale':''}`;showDailyChartMessage('empty',message);
}
function renderDailyChart(){
  const chart=window.DailyChart;
  if(!chart){showDailyChartMessage('error','차트 구성요소를 불러오지 못했습니다. 화면을 새로고침해 주세요.');return}
  updateDailyChartRangeButtons();
  const rangeEnd=dailyChartMeta?.rangeEnd||dailyChartBars.at(-1)?.date||'',bars=chart.filterBarsByRange(dailyChartBars,dailyChartRangePeriod,rangeEnd);
  if(!bars.length){showDailyChartEmpty();return}
  const figure=$('#dailyChartFigure'),status=$('#dailyChartState'),svg=$('#dailyChartSvg');
  dailyChartLoading=false;figure.classList.remove('hidden');status.className='daily-chart-state chart-ready';$('.daily-chart-panel')?.setAttribute('aria-busy','false');
  const measuredWidth=Math.round(svg.getBoundingClientRect().width||figure.getBoundingClientRect().width||640);
  const width=Math.max(320,measuredWidth),height=width<440?280:340;
  const model=chart.buildChartModel(bars,{width,height});
  if(!model){showDailyChartEmpty();return}
  svg.replaceChildren();svg.setAttribute('viewBox',`0 0 ${model.width} ${model.height}`);
  const stockName=$('#tradeName').textContent||dailyChartMeta?.name||dailyChartMeta?.code||'선택 종목';
  const summaryText=dailyChartSummaryText(model.summary),periodLabel=dailyChartPeriodSpec()?.label||dailyChartRangePeriod,aggregationText=model.aggregated?`원본 일봉 ${fmtNum(model.sourceCount)}개를 화면 폭에 맞춰 ${fmtNum(model.renderedCount)}개 구간으로 묶어 표시합니다.`:'';
  status.textContent=`${stockName} ${periodLabel} 일봉 ${model.sourceCount}개를 불러왔습니다.${model.aggregated?` 화면에는 ${model.renderedCount}개 구간으로 묶어 표시합니다.`:''}`;
  svg.append(svgNode('title',{id:'dailyChartSvgTitle'},`${stockName} ${periodLabel} 일봉과 거래량`));
  svg.append(svgNode('desc',{id:'dailyChartSvgDesc'},`빨간 봉은 종가가 시가보다 높고 파란 봉은 낮습니다. 아래 막대는 거래량입니다. ${aggregationText} ${summaryText}`));
  const {left,right,top,priceBottom,volumeTop,volumeHeight}=model.layout,plotRight=model.width-right;
  for(const tick of model.priceTicks){svg.append(svgNode('line',{class:'daily-chart-grid',x1:left,y1:tick.y,x2:plotRight,y2:tick.y}));svg.append(svgNode('text',{class:'daily-chart-axis',x:left-7,y:tick.y+3.5,'text-anchor':'end'},dailyChartMeta?.currency==='USD'?usd(tick.value):Math.round(tick.value).toLocaleString('ko-KR')))}
  svg.append(svgNode('line',{class:'daily-chart-divider',x1:left,y1:priceBottom+10,x2:plotRight,y2:priceBottom+10}));
  svg.append(svgNode('text',{class:'daily-chart-volume-title',x:left,y:volumeTop-6},`${model.aggregated?'구간 ':''}거래량 · 최대 ${chartVolume(model.maxVolume)}주`));
  for(const candle of model.candles){
    if(candle.volumeHeight>0)svg.append(svgNode('rect',{class:`daily-chart-volume ${candle.direction}`,x:candle.volumeX,y:candle.volumeY,width:candle.volumeWidth,height:Math.max(.7,candle.volumeHeight),'aria-hidden':'true'}));
    const group=svgNode('g',{class:`daily-chart-candle ${candle.direction}`,'aria-hidden':'true'});
    group.append(svgNode('line',{class:'daily-chart-wick',x1:candle.x,y1:candle.wickTop,x2:candle.x,y2:candle.wickBottom}));
    group.append(svgNode('rect',{class:'daily-chart-body',x:candle.bodyX,y:candle.bodyY,width:candle.bodyWidth,height:candle.bodyHeight,rx:.7}));
    const candleRange=candle.sourceCount>1?`${chartDate(candle.startDate)}~${chartDate(candle.endDate)} 거래일 ${candle.sourceCount}개 묶음`:chartDate(candle.endDate);
    group.append(svgNode('title',{},`${candleRange}, 시가 ${chartMoney(candle.open)}, 고가 ${chartMoney(candle.high)}, 저가 ${chartMoney(candle.low)}, 종가 ${chartMoney(candle.close)}, 거래량 ${fmtNum(candle.volume)}주`));
    svg.append(group);
  }
  for(const tick of model.dateTicks)svg.append(svgNode('text',{class:'daily-chart-axis',x:tick.x,y:model.height-7,'text-anchor':'middle'},chartAxisDate(tick.date)));
  $('#dailyChartAggregation').textContent=aggregationText;
  $('#dailyChartSummary').textContent=summaryText;
  const lastDate=model.summary.lastDate,source=dailyChartMeta?.sourceLabel||'금융위원회 주식시세정보 공공데이터',checked=chartUpdatedAt(dailyChartMeta?.updatedAt),stale=Boolean(dailyChartMeta?.stale),availability=chart.rangeAvailability(dailyChartMeta,dailyChartRangePeriod,model.summary.firstDate),responseLabel=chart.periodSpec(dailyChartMeta?.period)?.label||dailyChartMeta?.period||'',partialNote=availability.partial?` · 서버의 ${responseLabel?`${responseLabel} `:''}조회가 부분 응답${availability.coverageStart?` (서버 보유 범위 시작 ${chartDate(availability.coverageStart)})`:''}`:'',historyNote=availability.historyLimited?` · 선택 범위의 첫 제공 일봉 ${chartDate(availability.firstDisplayedDate)} (휴장일·상장일·공공데이터 제공 이력에 따라 시작일이 다를 수 있음)`:'';
  $('#dailyChartMeta').textContent=`${source} · 마지막 일봉 ${chartDate(lastDate)}${checked?` · 서버 확인 ${checked}`:''}${partialNote}${historyNote}${stale?' · 새 자료 확인 실패로 마지막 정상 자료 표시':''}`;
  $('#dailyChartMeta').className=`daily-chart-meta${stale||availability.partial?' stale':''}`;
}
async function selectDailyChartPeriod(period,{requestPeriod=period,dialogGeneration=tradeDialogGeneration,reset=false,reveal=true}={}){
  const chart=window.DailyChart,spec=chart?.periodSpec(period),requestSpec=chart?.periodSpec(requestPeriod);
  if(!chart||!spec||!requestSpec)return showDailyChartMessage('error','차트 조회 기간을 확인하지 못했습니다. 화면을 새로고침해 주세요.');
  if(reset)resetDailyChart();
  dailyChartRangePeriod=period;updateDailyChartRangeButtons(reveal);
  const code=selectedCode,fetchId=++dailyChartFetchId;
  const cached=getDailyChartCache(code);
  if(cached&&cached.coverageMonths>=requestSpec.months){dailyChartMeta=cached.meta||{};dailyChartBars=cached.bars||[];if(dailyChartBars.length)renderDailyChart();else showDailyChartEmpty();return}
  dailyChartBars=[];dailyChartMeta=null;$('#dailyChartSvg').replaceChildren();$('#dailyChartAggregation').textContent='';$('#dailyChartSummary').textContent='';$('#dailyChartMeta').textContent='';$('#dailyChartMeta').className='daily-chart-meta';
  showDailyChartMessage('loading',`${spec.label} 일봉을 불러오는 중...`);
  try{
    const entry=await ensureDailyChartData(code,requestPeriod);
    if(fetchId!==dailyChartFetchId||tradeDialogGeneration!==dialogGeneration||selectedCode!==code||dailyChartRangePeriod!==period||!$('#tradeDialog').open)return;
    dailyChartMeta=entry.meta||{};dailyChartBars=entry.bars||[];
    if(!dailyChartBars.length){showDailyChartEmpty();return}
    renderDailyChart();
  }catch(e){
    if(fetchId!==dailyChartFetchId||tradeDialogGeneration!==dialogGeneration||selectedCode!==code||dailyChartRangePeriod!==period||!$('#tradeDialog').open)return;
    console.warn('daily chart',e.message);$('#dailyChartMeta').textContent='일봉은 하루 1회 갱신되며 다음 영업일 오후에 반영될 수 있습니다.';showDailyChartMessage('error','일봉 차트를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
}
function loadDailyChart(code,dialogGeneration){resetDailyChart();return selectDailyChartPeriod('1m',{requestPeriod:'1y',dialogGeneration,reset:false,reveal:true})}

function relativeTime(value){
  const ts=Date.parse(value||''); if(!ts)return '';
  const sec=Math.max(0,Math.floor((Date.now()-ts)/1000));
  if(sec<60)return '방금 전'; if(sec<3600)return `${Math.floor(sec/60)}분 전`; if(sec<86400)return `${Math.floor(sec/3600)}시간 전`;
  if(sec<86400*7)return `${Math.floor(sec/86400)}일 전`; return new Date(ts).toLocaleDateString('ko-KR');
}
function renderNews(items){
  if(!items?.length){$('#newsList').innerHTML='<div class="news-empty">최근 관련 뉴스를 찾지 못했습니다.</div>';return}
  $('#newsList').innerHTML=items.map(n=>`<article class="news-item"><div class="news-time">${esc(relativeTime(n.pubDate))}</div><a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer" class="news-title">${esc(n.title)}</a>${n.description?`<p>${esc(n.description)}</p>`:''}${n.source?`<div class="news-source">${esc(n.source)}</div>`:''}<a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer" class="news-link">기사 읽기 →</a></article>`).join('')
}
async function loadNews(code,dialogGeneration=tradeDialogGeneration){
  $('#newsList').innerHTML='<div class="news-empty">뉴스를 불러오는 중...</div>';
  $('#newsHint').textContent='관련 뉴스 · 원문 링크';
  try{
    const d=await api(`/api/news?code=${encodeURIComponent(code)}`);
    if(tradeDialogGeneration!==dialogGeneration||selectedCode!==code||!$('#tradeDialog').open)return;
    if(!d.enabled){$('#newsList').innerHTML='<div class="news-empty">뉴스를 사용할 수 없습니다.</div>';return}
    renderNews(d.items||[]);
  }catch(e){if(tradeDialogGeneration===dialogGeneration&&selectedCode===code&&$('#tradeDialog').open)$('#newsList').innerHTML=`<div class="news-empty">뉴스를 불러오지 못했습니다. ${esc(e.message)}</div>`}
}

function blockReason(s,h){if(s?.tradeBlockedReason)return s.tradeBlockedReason;if(h?.status&&h.status!=='ACTIVE')return {HALTED:'거래정지 상태입니다.',DELISTED:'상장폐지되어 거래할 수 없습니다.',REMOVED:'상장 종목 목록에서 제외되어 거래할 수 없습니다.'}[h.status]||'현재 거래할 수 없는 보유주식입니다.';if(s?.active===false)return'상장 종목 목록에서 제외되어 거래할 수 없습니다.';if(s?.tradingHalt)return'현재 거래정지 종목입니다.';if(s?.liquidation)return'정리매매 종목은 교육용 프로그램에서 거래하지 않습니다.';return''}
async function openTrade(code){
  if(!state)return;
  const dialogGeneration=++tradeDialogGeneration;selectedCode=code;tradeSide='BUY';
  renderKrMarketSession();
  let s=stockCache.get(code);
  if(!s){await ensureStockInfo([code]);if(tradeDialogGeneration!==dialogGeneration||selectedCode!==code)return;s=stockCache.get(code)||{code,name:code,market:'',active:false}}
  const h=state.holdings?.[code];
  $('#chartSchedule').textContent=s.market==='US'?'미국 달러 일봉 · 전일 종가 · 하루 1회':'공공데이터 일봉 · 하루 1회 · 다음 영업일 오후 반영';
  $('.daily-chart-delay').textContent=s.market==='US'?'달러 기준 조정 전 일봉입니다. 주식 분할 시 가격이 끊겨 보일 수 있으며 투자수익률 차트가 아닙니다. 최근 최대 100거래일 자료를 표시합니다. 원화 거래에는 별도의 일별 환율을 적용합니다.':'실시간·시간봉 차트가 아닙니다. 공공데이터의 원시 일별 가격이며 수정주가·투자수익률이 아닙니다. 휴장일에는 봉이 없고, 긴 기간은 화면 폭에 맞춰 여러 거래일을 한 구간으로 묶어 표시합니다. 거래일 자료는 다음 영업일 오후에 반영될 수 있습니다.';
  $('#tradeCode').textContent=codeLabel(s);$('#tradeName').textContent=s.name;$('#tradeMarket').textContent=marketKo(s.market);$('#tradePrice').textContent='기준가격 확인 중...';$('#tradeChange').textContent='';if($('#tradeSource'))$('#tradeSource').textContent='';$('#tradeCash').textContent=fmt(state.cash);$('#tradeOwned').textContent=`${h?.qty||0}주`;$('#tradeQty').value=1;$('#tradeComment').value='';$('#journalCompany').value='';$('#journalReason').value='';$('#journalFeedback').classList.add('hidden');
  let reason=blockReason(s,h);$('#tradeStatus').textContent=reason;$('#tradeStatus').classList.toggle('hidden',!reason);setTradeSide('BUY');$('#tradeSubmit').disabled=true;
  if(!$('#tradeDialog').open)$('#tradeDialog').showModal();
  loadDailyChart(code,dialogGeneration);loadNews(code,dialogGeneration);
  try{
    const p=await fetchQuoteUntilReady(code);
    if(tradeDialogGeneration!==dialogGeneration||selectedCode!==code||!$('#tradeDialog').open)return;
    if($('#tradeSource'))$('#tradeSource').textContent=sourceText(p);
    if(!p?.price&&!reason){reason='공공데이터 기준가격이 아직 준비되지 않아 매매할 수 없습니다.';$('#tradeStatus').textContent=reason;$('#tradeStatus').classList.remove('hidden');$('#tradeSubmit').disabled=true;}
    $('#tradePrice').textContent=p?.price?pricePrimary(p):'기준가격 없음';$('#tradeChange').textContent=reason||changeText(p);$('#tradeChange').className=reason?'down':changeClass(p?.changeRate||0);$('#tradeSubmit').disabled=Boolean(reason)||!(Number(p?.price)>0);updateEstimate();renderMarket();
    renderLiveTradePrice();
  }catch(e){if(tradeDialogGeneration!==dialogGeneration||selectedCode!==code||!$('#tradeDialog').open)return;$('#tradePrice').textContent='기준가격 없음';$('#tradeSubmit').disabled=true;if(!reason)toast(e.message)}
}
function setTradeSide(side){tradeSide=side;$('#journalFields').classList.toggle('hidden',side!=='BUY'||!config?.aiJournalEnabled);$('#buyTab').classList.toggle('active',side==='BUY');$('#sellTab').classList.toggle('active',side==='SELL');const b=$('#tradeSubmit');b.textContent=side==='BUY'?'매수하기':'매도하기';b.classList.toggle('btn-buy',side==='BUY');b.classList.toggle('btn-sell',side==='SELL');updateEstimate()}
function feeFor(amount){return Math.ceil(Number(amount||0)*Number(config?.tradeFeeRate||0))}
function updateEstimate(){const qp=priceMap.get(selectedCode),p=qp?.price||0,q=Math.max(0,Number($('#tradeQty').value||0));if(!p){$('#estimate').textContent='체결 시 계산';$('#feeEstimate').textContent='';return}const gross=quoteTotal(qp,q),fee=feeFor(gross),net=tradeSide==='BUY'?gross+fee:Math.max(0,gross-fee);$('#estimate').textContent=fmt(net);$('#feeEstimate').textContent=`주식 ${fmt(gross)} · 수수료 ${fmt(fee)} · ${tradeSide==='BUY'?'총 필요금액':'실제 수령액'} ${fmt(net)}`}
function showTradeFeedback(message){
  const feedback=$('#journalFeedback');
  feedback.textContent=message;
  feedback.classList.remove('hidden');
  feedback.focus({preventScroll:true});
  feedback.scrollIntoView({block:'nearest'});
}
async function submitTrade(){
  if(!state||!selectedCode)return;
  const qty=Number($('#tradeQty').value);if(!Number.isInteger(qty)||qty<1)return showTradeFeedback('수량은 1주 이상의 정수로 입력해 주세요.');
  const code=selectedCode,side=tradeSide,dialogGeneration=tradeDialogGeneration,comment=$('#tradeComment').value.trim(),b=$('#tradeSubmit');
  let journal=side==='BUY'&&config?.aiJournalEnabled?{company:$('#journalCompany').value.trim(),reason:$('#journalReason').value.trim()}:undefined;
  if(journal&&!journal.company&&!journal.reason)journal=undefined;
  $('#journalFeedback').classList.add('hidden');
  b.disabled=true;b.textContent=journal?'답변 평가와 매수 처리 중...':'기준가격 확인 중...';
  try{
    const d=await api('/api/trade',{method:'POST',body:JSON.stringify({side,code,qty,comment,journal})});
    acceptStudentState(d.state);priceMap.set(code,{...(priceMap.get(code)||{}),code,price:d.execution.price,updatedAt:Date.now(),source:d.execution.source});renderAll();
    if(selectedCode===code&&tradeDialogGeneration===dialogGeneration&&$('#tradeDialog').open)$('#tradeDialog').close();
    toast(`${d.execution.name} ${qty}주 ${side==='BUY'?'매수':'매도'} 완료 · 수수료 ${fmt(d.execution.fee)}${d.execution.journal?` · 학습 보상 +${fmt(d.execution.journal.reward)}`:''}`);
  }catch(e){if(selectedCode===code&&tradeDialogGeneration===dialogGeneration&&$('#tradeDialog').open)showTradeFeedback(e.message);else toast(e.message);}
  finally{if(selectedCode===code&&tradeDialogGeneration===dialogGeneration&&$('#tradeDialog').open){b.disabled=false;b.textContent=tradeSide==='BUY'?'매수하기':'매도하기'}}
}

async function init(){
  const generation=sessionGeneration;
  config=await api('/api/config');
  for(const s of config.popular||[])stockCache.set(s.code,s);
  renderPriceMode();
  renderKrMarketSession();
  displayedStocks=config.popular||[];
  searchTotal=displayedStocks.length;
  const refreshMs=Number(config?.marketData?.kr?.refreshMs||config?.marketDataRefreshMs||86_400_000),refreshMinutes=Math.round(refreshMs/60_000),refreshLabel=refreshMs===86_400_000?'하루 1회':`${refreshMinutes}분마다`;
  $('#usMarketStatus').textContent=config.marketData?.us?.setupRequired?'미국 10종목 · 시세 공급자 연결 준비 중 (거래는 연결 후 가능)':'미국 10종목 · 전일 종가 · 한국시간 오전 9시부터 하루 한 번 갱신 · 원화 모의 거래';
  $('#priceStatus').textContent=`국내 ${Number(config.universe.count||0).toLocaleString()}개 종목 검색 가능 · 공공데이터 ${config?.marketData?.kr?.asOfDate?dateKo(config.marketData.kr.asOfDate):'준비 중'} · ${refreshLabel} 새 자료 확인 · 수수료 ${(Number(config.tradeFeeRate||0)*100).toFixed(3)}%`;
  renderMarket();
  await searchStocks();
  if(generation!==sessionGeneration)return;

  if(refreshToken){
    const cached=loadCsLogin();
    if(cached)studentInfo={classCode:cached.classCode,className:cached.className,nickname:cached.nickname};
    const ok=await tryRefresh();
    if(generation!==sessionGeneration)return;
    if(ok){
      await refreshMe();if(generation!==sessionGeneration)return;showApp();return
    }
    if(generation!==sessionGeneration)return;
    refreshToken='';accessToken=null;localStorage.removeItem('cs_refresh');
  }
  prefillLogin();
}

$('#joinBtn').onclick=join;
document.querySelectorAll('#classCode,#nickname,#pin').forEach(el=>el.addEventListener('keydown',e=>{if(e.key==='Enter')join()}));
$('#logoutBtn').onclick=logout;
$('#tradeClose').onclick=()=>$('#tradeDialog').close();$('#tradeDialog').addEventListener('close',()=>{tradeDialogGeneration++;dailyChartFetchId++;dailyChartLoading=false;clearTimeout(dailyChartResizeTimer)});$('#buyTab').onclick=()=>setTradeSide('BUY');$('#sellTab').onclick=()=>setTradeSide('SELL');$('#tradeQty').oninput=updateEstimate;$('#tradeSubmit').onclick=submitTrade;
document.querySelectorAll('.daily-chart-range').forEach(button=>{button.onclick=()=>selectDailyChartPeriod(button.dataset.chartPeriod,{dialogGeneration:tradeDialogGeneration,reveal:true});button.addEventListener('focus',()=>revealDailyChartRange(button))});
$('#stockSort').onchange=()=>searchStocks(true).catch(e=>toast(e.message));
function browseFromHome(sort){$('#search').value='';$('#marketFilter').value='KR';$('#stockSort').value=sort;switchTab('market');searchStocks(true).catch(e=>toast(e.message))}
$('#browseSmall').onclick=()=>browseFromHome('cap-asc');$('#browseAll').onclick=()=>browseFromHome('name');
$('#search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>searchStocks(true).catch(e=>toast(e.message)),250)};$('#marketFilter').onchange=()=>searchStocks(true).catch(e=>toast(e.message));$('#moreBtn').onclick=()=>searchStocks(false).catch(e=>toast(e.message));
document.querySelectorAll('.quick-qty button').forEach(b=>b.onclick=()=>{const p=priceMap.get(selectedCode)?.price||1,h=state.holdings?.[selectedCode]?.qty||0;if(b.dataset.q==='max'&&tradeSide==='BUY'){let q=Math.floor(Number(state.cash||0)/(p*(1+Number(config?.tradeFeeRate||0))));const qp=priceMap.get(selectedCode);while(q>0&&quoteTotal(qp,q)+feeFor(quoteTotal(qp,q))>Number(state.cash||0))q--;while(q<100000&&quoteTotal(qp,q+1)+feeFor(quoteTotal(qp,q+1))<=Number(state.cash||0))q++;q=Math.min(q,100000);$('#tradeQty').value=q}else $('#tradeQty').value=b.dataset.q==='max'?h:b.dataset.q;updateEstimate()});
function switchTab(tab){document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x.dataset.tab===tab));document.querySelectorAll('.tabpage').forEach(x=>x.classList.add('hidden'));const page=$(`#tab-${tab}`);if(page)page.classList.remove('hidden');if(tab==='home'){renderStats();renderHome()}if(tab==='portfolio'){renderPortfolio();refreshHeldQuotes()}if(tab==='history'){renderHistory();renderHistoryCards()}window.scrollTo({top:0,behavior:'smooth'})}
document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>switchTab(b.dataset.tab));document.querySelectorAll('.tab-jump').forEach(b=>b.onclick=()=>switchTab(b.dataset.go));
$('#refreshPortfolio').onclick=refreshHeldQuotes;

document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&state)refreshMe().catch(e=>console.warn(e.message))});
window.addEventListener('resize',()=>{if(!$('#tradeDialog').open||dailyChartLoading||!dailyChartBars.length)return;clearTimeout(dailyChartResizeTimer);const dialogGeneration=tradeDialogGeneration,fetchId=dailyChartFetchId,code=selectedCode;dailyChartResizeTimer=setTimeout(()=>{if($('#tradeDialog').open&&!dailyChartLoading&&dailyChartBars.length&&tradeDialogGeneration===dialogGeneration&&dailyChartFetchId===fetchId&&selectedCode===code)renderDailyChart()},120)});

window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;$('#installAppBtn')?.classList.remove('hidden')});
$('#installAppBtn').onclick=async()=>{if(!installPrompt)return toast('브라우저 메뉴에서 앱 설치 또는 홈 화면에 추가를 선택하세요.');installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;$('#installAppBtn').classList.add('hidden')};
window.addEventListener('appinstalled',()=>{installPrompt=null;$('#installAppBtn')?.classList.add('hidden');toast('앱으로 설치되었습니다.')});
if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('/service-worker.js').catch(e=>console.warn('service worker',e.message)));

setInterval(renderKrMarketSession,1000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)renderKrMarketSession()});
init().catch(e=>{console.error(e);toast('서버 연결에 실패했습니다.');$('#marketMode').textContent='서버 연결 실패'});
