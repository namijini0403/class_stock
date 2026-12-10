'use strict';
const WebSocket=require('ws');
const BASE='https://openapi.koreainvestment.com:9443';
const WS_URL='ws://ops.koreainvestment.com:21000/tryitout';
const CACHE_MS=5000,MAX_SUBSCRIPTIONS=40;
function number(value){const text=String(value??'').replace(/,/g,'').trim();return text&&Number.isFinite(Number(text))?Number(text):NaN;}
function date(value){const s=String(value||'');if(!/^\d{8}$/.test(s))return '';const d=`${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6)}`;return new Date(`${d}T00:00:00Z`).toISOString().slice(0,10)===d?d:'';}
function signed(value,sign){const n=number(value);return ['4','5'].includes(String(sign))?-Math.abs(n):String(sign)==='3'?0:n;}
function parseQuote(output,stock,now){
  const price=number(output?.stck_prpr),change=signed(output?.prdy_vrss,output?.prdy_vrss_sign),changeRate=signed(output?.prdy_ctrt,output?.prdy_vrss_sign);
  if(!Number.isSafeInteger(price)||price<=0||!Number.isFinite(change)||!Number.isFinite(changeRate))throw new Error('KIS 현재가 응답이 올바르지 않습니다.');
  if(output.stck_shrn_iscd&&output.stck_shrn_iscd!==stock.code)throw new Error('KIS 응답의 종목코드가 일치하지 않습니다.');
  return {code:stock.code,name:stock.name,market:stock.market,price,change,changeRate,
    open:number(output.stck_oprc)||0,high:number(output.stck_hgpr)||0,low:number(output.stck_lwpr)||0,
    volume:number(output.acml_vol)||0,tradeValue:number(output.acml_tr_pbmn)||0,
    asOfDate:date(output.stck_bsop_date),updatedAt:now,source:'KIS_KR',sourceLabel:'한국투자증권 · KRX 현재가',
    delayed:false,transport:'rest',stale:false,active:stock.active!==false,tradingHalt:output.iscd_stat_cls_code==='51'||output.temp_stop_yn==='Y'};
}
class KisMarket{
  constructor({enabled=process.env.KIS_ENABLED==='true',appKey=process.env.KIS_APP_KEY||'',appSecret=process.env.KIS_APP_SECRET||'',fetcher=globalThis.fetch,Socket=WebSocket,now=Date.now}={}){
    this.enabled=enabled;this.appKey=appKey;this.appSecret=appSecret;this.fetcher=fetcher;this.Socket=Socket;this.now=now;
    this.token='';this.tokenExpiresAt=0;this.tokenTask=null;this.nextAuthAt=0;this.approval='';this.approvalExpiresAt=0;
    this.cache=new Map();this.inflight=new Map();this.wanted=new Map();this.subscribed=new Set();this.queue=Promise.resolve();this.nextRequestAt=0;
    this.socket=null;this.connectTask=null;this.retryAt=0;this.error='';this.streamError='';this.closed=false;
  }
  status(){return {enabled:this.enabled,configured:Boolean(this.appKey&&this.appSecret),connected:this.socket?.readyState===1,
    subscriptions:this.subscribed.size,maxSubscriptions:MAX_SUBSCRIPTIONS,refreshMs:CACHE_MS,error:this.error,streamError:this.streamError,source:'한국투자증권 KIS · KRX',readOnly:true};}
  async request(path,options){
    let response;
    try{response=await this.fetcher(BASE+path,{...options,signal:AbortSignal.timeout(10000)});}catch{throw new Error('KIS 시세 서버에 연결하지 못했습니다.');}
    if(!response.ok){if(response.status===401)this.tokenExpiresAt=0;throw new Error(`KIS 시세 요청 실패 (HTTP ${response.status})`);}
    let body;try{body=await response.json();}catch{throw new Error('KIS 응답 형식이 올바르지 않습니다.');}
    // Never relay provider text: authentication errors can contain credentials.
    if(body.rt_cd!==undefined&&String(body.rt_cd)!=='0')throw new Error('KIS 요청이 거절되었습니다. 키·이용 권한·호출 한도를 확인하세요.');
    return body;
  }
  async accessToken(){
    if(this.token&&this.tokenExpiresAt>this.now()+60000)return this.token;
    if(this.tokenTask)return this.tokenTask;
    if(this.now()<this.nextAuthAt)throw new Error('KIS 인증 재시도 대기 중입니다. 1분 뒤 다시 확인하세요.');
    this.nextAuthAt=this.now()+60000;
    this.tokenTask=(async()=>{
      const body=await this.request('/oauth2/tokenP',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({grant_type:'client_credentials',appkey:this.appKey,appsecret:this.appSecret})});
      if(!body.access_token||!(Number(body.expires_in)>60))throw new Error('KIS 인증키 발급에 실패했습니다.');
      this.token=body.access_token;this.tokenExpiresAt=this.now()+Number(body.expires_in)*1000;return this.token;
    })();
    try{return await this.tokenTask;}finally{this.tokenTask=null;}
  }
  async limited(task){
    const pending=this.queue.then(async()=>{
      const delay=Math.max(0,this.nextRequestAt-this.now());if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
      this.nextRequestAt=this.now()+100;return task();
    });
    this.queue=pending.catch(()=>{});return pending;
  }
  async quote(stock,{force=false}={}){
    if(!this.enabled||!this.appKey||!this.appSecret)throw new Error('KIS 앱키와 앱시크릿을 서버에 설정해 주세요.');
    if(!/^\d{6}$/.test(stock?.code||''))throw new Error('국내 종목코드를 확인하세요.');
    this.watch(stock);
    const cached=this.cache.get(stock.code);
    if(!force&&cached&&!cached.stale&&this.now()-cached.updatedAt<CACHE_MS)return {...cached};
    if(this.inflight.has(stock.code))return this.inflight.get(stock.code);
    const task=this.limited(async()=>{
      try{
        const token=await this.accessToken();
        const params=new URLSearchParams({FID_COND_MRKT_DIV_CODE:'J',FID_INPUT_ISCD:stock.code});
        const body=await this.request('/uapi/domestic-stock/v1/quotations/inquire-price?'+params,{headers:{authorization:'Bearer '+token,appkey:this.appKey,appsecret:this.appSecret,tr_id:'FHKST01010100',custtype:'P'}});
        const quote=parseQuote(body.output,stock,this.now());this.cache.delete(stock.code);this.cache.set(stock.code,quote);
        while(this.cache.size>200)this.cache.delete(this.cache.keys().next().value);
        this.error='';return {...quote};
      }catch(e){this.error=e.message;throw e;}
    });
    this.inflight.set(stock.code,task);
    try{return await task;}finally{this.inflight.delete(stock.code);}
  }
  watch(stock){
    this.wanted.delete(stock.code);this.wanted.set(stock.code,stock);
    while(this.wanted.size>MAX_SUBSCRIPTIONS){const old=this.wanted.keys().next().value;this.wanted.delete(old);if(this.subscribed.has(old)){this.sendSubscription(old,'2');this.subscribed.delete(old);}}
    if(this.socket?.readyState===1){if(!this.subscribed.has(stock.code))this.sendSubscription(stock.code,'1');}
    else this.connect().catch(()=>{});
  }
  sendSubscription(code,type){
    if(this.socket?.readyState!==1)return;
    this.socket.send(JSON.stringify({header:{approval_key:this.approval,custtype:'P',tr_type:type,'content-type':'utf-8'},body:{input:{tr_id:'H0STCNT0',tr_key:code}}}));
    if(type==='1')this.subscribed.add(code);
  }
  async connect(){
    if(this.closed||this.connectTask||this.socket||this.now()<this.retryAt)return;
    this.connectTask=(async()=>{
      try{
        if(!this.approval||this.approvalExpiresAt<=this.now()){
          const body=await this.request('/oauth2/Approval',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({grant_type:'client_credentials',appkey:this.appKey,secretkey:this.appSecret})});
          if(!body.approval_key)throw new Error('KIS 실시간 접속키 발급에 실패했습니다.');
          this.approval=body.approval_key;this.approvalExpiresAt=this.now()+23*60*60*1000;
        }
        if(this.closed)return;
        const socket=new this.Socket(WS_URL,{handshakeTimeout:10000,maxPayload:1024*1024});this.socket=socket;
        socket.on('open',()=>{this.streamError='';for(const code of this.wanted.keys())this.sendSubscription(code,'1');});
        socket.on('message',raw=>this.receive(String(raw)));
        socket.on('error',()=>{this.streamError='KIS 실시간 연결이 원활하지 않아 현재가 조회로 확인합니다.';socket.terminate();});
        socket.on('close',()=>{if(this.socket!==socket)return;this.socket=null;this.subscribed.clear();this.retryAt=this.now()+30000;this.streamError='KIS 실시간 연결이 끊겨 현재가 조회로 확인합니다.';for(const [code,quote] of this.cache)if(quote.transport==='websocket')this.cache.set(code,{...quote,stale:true});});
      }catch{this.retryAt=this.now()+30000;this.streamError='KIS 실시간 접속에 실패해 현재가 조회로 확인합니다.';}
    })();
    try{await this.connectTask;}finally{this.connectTask=null;}
  }
  receive(raw){
    if(raw.startsWith('{')){
      try{const message=JSON.parse(raw);if(message.header?.tr_id==='PINGPONG')this.socket?.pong(raw);
        else if(message.body?.rt_cd&&message.body.rt_cd!=='0'){this.streamError='KIS 실시간 구독이 거절되었습니다. 현재가 조회로 확인합니다.';this.socket?.terminate();}
      }catch{}return;
    }
    const parts=raw.split('|');if(parts[0]!=='0'||parts[1]!=='H0STCNT0')return;
    const count=Number(parts[2]),fields=(parts[3]||'').split('^');
    if(!Number.isInteger(count)||count<1||fields.length%count!==0)return;
    const width=fields.length/count;if(width<46)return;
    for(let i=0;i<count;i++){
      const f=fields.slice(i*width,(i+1)*width),stock=this.wanted.get(f[0]);if(!stock)continue;
      try{
        const quote=parseQuote({stck_prpr:f[2],prdy_vrss_sign:f[3],prdy_vrss:f[4],prdy_ctrt:f[5],stck_oprc:f[7],stck_hgpr:f[8],stck_lwpr:f[9],acml_vol:f[13],acml_tr_pbmn:f[14],stck_bsop_date:f[33],temp_stop_yn:f[35]},stock,this.now());
        if(!quote.asOfDate||!/^\d{6}$/.test(f[1]))continue;
        const previous=this.cache.get(stock.code),eventTime=quote.asOfDate+'T'+f[1];
        if(previous?.asOfDate>quote.asOfDate||(previous?.eventTime&&previous.eventTime>eventTime))continue;
        this.cache.set(stock.code,{...quote,transport:'websocket',sourceLabel:'한국투자증권 · KRX 실시간 체결가',eventTime,quoteTime:`${f[1].slice(0,2)}:${f[1].slice(2,4)}:${f[1].slice(4)}`});
      }catch{}
    }
  }
  close(){this.closed=true;const socket=this.socket;this.socket=null;socket?.terminate();this.subscribed.clear();}
}
module.exports={KisMarket,parseQuote,CACHE_MS,MAX_SUBSCRIPTIONS};
