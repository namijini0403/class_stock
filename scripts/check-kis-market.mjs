import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const {KisMarket,parseQuote,MAX_SUBSCRIPTIONS}=createRequire(import.meta.url)('../lib/kis-market');
const stock={code:'005930',name:'삼성전자',market:'KOSPI',active:true};
const output={stck_prpr:'70000',prdy_vrss:'1000',prdy_vrss_sign:'5',prdy_ctrt:'1.41',stck_oprc:'71000',stck_hgpr:'72000',stck_lwpr:'69000',acml_vol:'123',stck_bsop_date:'20261028'};
assert.equal(parseQuote(output,stock,1).change,-1000);
assert.equal(parseQuote(output,stock,1).changeRate,-1.41);
assert.throws(()=>parseQuote({...output,stck_prpr:'0'},stock,1));
assert.throws(()=>parseQuote({...output,stck_shrn_iscd:'000660'},stock,1));
class FakeSocket extends EventEmitter{
  constructor(url,options){super();this.url=url;this.options=options;this.readyState=0;this.sent=[];this.pongs=[];FakeSocket.last=this;}
  open(){this.readyState=1;this.emit('open');}
  send(raw){this.sent.push(JSON.parse(raw));}
  pong(raw){this.pongs.push(raw);}
  terminate(){this.readyState=3;this.emit('close');}
}
let now=Date.parse('2026-10-28T10:00:00+09:00'),failed=false,auths=0,approvals=0,quotes=0;
const urls=[];
const service=new KisMarket({enabled:true,appKey:'PRIVATE_APPKEY',appSecret:'PRIVATE_SECRET',Socket:FakeSocket,now:()=>now,fetcher:async(url,options)=>{
  urls.push(url);
  if(url.endsWith('/oauth2/tokenP')){auths++;assert.equal(JSON.parse(options.body).appsecret,'PRIVATE_SECRET');return {ok:true,json:async()=>({access_token:'PRIVATE_TOKEN',expires_in:86400})};}
  if(url.endsWith('/oauth2/Approval')){approvals++;return {ok:true,json:async()=>({approval_key:'PRIVATE_APPROVAL'})};}
  assert.equal(options.headers.tr_id,'FHKST01010100');assert.equal(new URL(url).searchParams.get('FID_COND_MRKT_DIV_CODE'),'J');
  quotes++;return {ok:true,json:async()=>failed?{rt_cd:'1',msg1:'PRIVATE_SECRET PRIVATE_TOKEN'}:{rt_cd:'0',output}};
}});
const batch=await Promise.all([service.quote(stock),service.quote(stock),service.quote({...stock,code:'000660'})]);
assert.equal(auths,1,'Concurrent requests must share one token');assert.equal(approvals,1);assert.equal(quotes,2,'Same-stock requests must share one fetch');
assert.equal(batch[0].transport,'rest');assert.equal(batch[0].price,70000);
await service.quote(stock);assert.equal(quotes,2,'Recent price must be cached');
const socket=FakeSocket.last;socket.open();assert.equal(socket.sent.length,2);
assert.equal(socket.sent[0].body.input.tr_id,'H0STCNT0');assert.equal(socket.sent[0].header.tr_type,'1');
const frame=(code,price,time='100001',day='20261028')=>{
  const f=Array(47).fill('0');Object.assign(f,{0:code,1:time,2:String(price),3:'2',4:'100',5:'0.14',7:'71000',8:'72000',9:'69000',13:'150',14:'100000',33:day,35:'N'});return f.join('^');
};
socket.emit('message','0|H0STCNT0|002|'+frame('005930',70100)+'^'+frame('000660',150000));
const tick=await service.quote(stock);assert.equal(tick.price,70100);assert.equal(tick.transport,'websocket');assert.equal(tick.quoteTime,'10:00:01');
socket.emit('message','0|H0STCNT0|001|'+frame('005930',1,'095900'));
assert.equal((await service.quote(stock)).price,70100,'Older trade must not overwrite newer tick');
socket.emit('message','0|H0STCNT0|001|broken');assert.equal((await service.quote(stock)).price,70100);
socket.emit('message','{"header":{"tr_id":"PINGPONG"}}');assert.equal(socket.pongs.length,1);
service.nextRequestAt=0;await service.quote(stock,{force:true});assert.equal(quotes,3,'Trade must force a fresh REST request');
failed=true;now+=6000;service.nextRequestAt=0;
await assert.rejects(service.quote(stock),/KIS 요청이 거절/);
assert.doesNotMatch(JSON.stringify(service.status()),/PRIVATE_/,'Never expose provider secrets');
for(let i=0;i<MAX_SUBSCRIPTIONS+3;i++)service.watch({...stock,code:String(i).padStart(6,'0')});
assert.equal(service.wanted.size,MAX_SUBSCRIPTIONS);assert.equal(service.subscribed.size,MAX_SUBSCRIPTIONS);
assert.ok(socket.sent.some(message=>message.header.tr_type==='2'),'Eviction must unsubscribe');
socket.emit('message','{"header":{"tr_id":"H0STCNT0"},"body":{"rt_cd":"1"}}');assert.equal(service.status().connected,false);
assert.ok(service.status().streamError);
service.close();
const disabled=new KisMarket({enabled:true,appKey:'',appSecret:'',fetcher:()=>assert.fail('Missing keys must never issue a request')});
await assert.rejects(disabled.quote(stock),/앱키/);disabled.close();

// Exercise the server's real owner/epoch guard without starting its DB or HTTP server.
const source=readFileSync(new URL('../server.js',import.meta.url),'utf8');
let actor=null,epoch=2;
const context=vm.createContext({kisMarket:{enabled:true},KIS_OWNER_STUDENT_ID:'owner',getStudentAuth:()=>actor,db:{query:async()=>({rows:[{token_epoch:epoch}]})}});
vm.runInContext(source.slice(source.indexOf('async function canUsePersonalQuotes('),source.indexOf('const prices = new Map();')),context);
assert.equal(await vm.runInContext('canUsePersonalQuotes({})',context),false);
actor={sid:'someone-else',epo:2};assert.equal(await vm.runInContext('canUsePersonalQuotes({})',context),false);
actor={sid:'owner',epo:1};assert.equal(await vm.runInContext('canUsePersonalQuotes({})',context),false);
actor={sid:'owner',epo:2};assert.equal(await vm.runInContext('canUsePersonalQuotes({})',context),true);
assert.ok(urls.every(url=>url.includes('/oauth2/')||url.includes('/quotations/inquire-price?')),'Only auth and read-only quote endpoints may be called');

// Refresh the real client dialog without resetting quantity, side, or chart.
const elements=new Map();
const document={hidden:false,querySelector(selector){if(!elements.has(selector))elements.set(selector,{open:selector==='#tradeDialog',value:'2',textContent:'',className:'',classList:{toggle(name,on){this[name]=on}}});return elements.get(selector)}};
const client=vm.createContext({console,document,localStorage:{getItem(){return null}},clearTimeout,clearInterval,setTimeout});
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
vm.runInContext(app.slice(0,app.indexOf("$('#joinBtn').onclick=join;")),client);
vm.runInContext("config={marketData:{realtime:{enabled:true}},tradeFeeRate:0};state={accountId:'owner',holdings:{}};accessToken='login';selectedCode='005930';stockCache.set('005930',{code:'005930',active:true});renderStats=renderHome=renderMarket=renderPortfolio=()=>{};",client);
client.payload={quotes:[tick]};
vm.runInContext('api=async()=>payload',client);
await vm.runInContext("refreshQuotes(['005930'])",client);
assert.equal(elements.get('#tradeSubmit').disabled,false);
assert.match(elements.get('#tradeSource').textContent,/실시간 체결가/);
assert.equal(elements.get('#tradeQty').value,'2','Quote refresh must preserve entered quantity');
client.payload={quotes:[{code:'005930',error:'시세 연결 실패'}]};
await vm.runInContext("refreshQuotes(['005930'])",client);
assert.equal(elements.get('#tradeSubmit').disabled,true,'Failed refresh must block stale-price trading');
assert.match(elements.get('#tradeStatus').textContent,/시세 연결 실패/);
console.log('PASS: KIS auth sharing, REST cache/fresh trade, multi-tick stream, heartbeat, out-of-order data, subscription limits, safe errors and owner/epoch guard');
