// Uses only newly created synthetic students; cleans them up even on failure.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
if(!process.argv.includes('--live'))throw new Error('--live 옵션이 필요합니다.');
const base=process.env.BASE_URL;
assert.ok(base&&process.env.ADMIN_PASSWORD,'서버 주소와 관리자 인증 설정이 필요합니다.');
async function call(path,token,body){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(60000)});return {status:r.status,...await r.json()};}
const admin=await call('/api/teacher/login',null,{id:'admin',password:process.env.ADMIN_PASSWORD});
assert.equal(admin.status,200);assert.ok(admin.token);
const classes=await call('/api/admin/classes',admin.token);const code=classes.classes?.[0]?.code;assert.ok(code,'점검에 사용할 기존 학급이 없습니다.');
const created=[];
const answers={company:'삼성전자는 스마트폰과 반도체를 만들어요.',reason:'우리 가족은 갤럭시를 오래 쓰고 편하다고 해요. 저처럼 계속 쓰는 사람이 있으면 회사에도 도움이 될 것 같아요.'};
try{
  const health=await call('/api/health');assert.equal(health.db,true);
  const cfg=await call('/api/config');assert.equal(cfg.aiJournalEnabled,true);
  console.log('PASS: 운영 Postgres 및 AI 보상 활성화');
  for(const [label,journal,expected] of [['우수',answers,1000],['기본',{company:answers.company,reason:'전자제품을 만드는 회사에 투자해 보고 싶어요.'},500]]){
    const nickname='학습점검'+crypto.randomBytes(8).toString('hex').replace(/[0-9]/g,n=>String.fromCharCode(103+Number(n)));
    const join=await call('/api/auth/join',null,{classCode:code,nickname,pin:'4826'});
    assert.equal(join.status,200);assert.ok(join.studentId);created.push(join.studentId);
    const token=join.accessToken;
    // Funds apply exclusively to this newly created fixture, never to a whole class.
    const deposit=await call('/api/teacher/command',admin.token,{studentIds:[join.studentId],amount:10000000,reason:'자동 검증 임시 계정 자금',requestId:crypto.randomUUID()});assert.equal(deposit.status,200);
    const before=(await call('/api/me',token)).state;
    const buy=await call('/api/trade',token,{side:'BUY',code:'005930',qty:1,journal});
    assert.equal(buy.status,200,buy.error);assert.equal(buy.execution.journal.reward,expected);
    assert.equal(buy.state.cash,before.cash-buy.execution.amount-buy.execution.fee+expected);
    const saved=(await call('/api/me',token)).state;
    assert.equal(saved.journalRewardTotal,expected);assert.equal(saved.transactions[0].journal.company,journal.company);
    const second=await call('/api/trade',token,{side:'BUY',code:'005930',qty:1,journal});assert.equal(second.status,200,second.error);assert.equal(second.execution.journal.reward,0);assert.equal(second.state.journalRewardTotal,expected);
    const sell=await call('/api/trade',token,{side:'SELL',code:'005930',qty:2});assert.equal(sell.status,200,sell.error);assert.ok(!sell.state.holdings['005930']);
    const roster=await call('/api/teacher/students?classCode='+code,admin.token);const student=roster.students.find(s=>s.studentId===join.studentId);
    assert.equal(student.journalRewardTotal,expected);assert.equal(student.journals.length,2);
    console.log(`PASS: ${label} ${expected}원 지급, DB 재조회, 중복 지급 차단, 매도, 교사 기록`);
  }
  const nickname='보완점검'+crypto.randomBytes(8).toString('hex').replace(/[0-9]/g,n=>String.fromCharCode(103+Number(n)));
  const join=await call('/api/auth/join',null,{classCode:code,nickname,pin:'4826'});assert.equal(join.status,200);created.push(join.studentId);
  await call('/api/teacher/command',admin.token,{studentIds:[join.studentId],amount:10000000,reason:'자동 검증 임시 계정 자금',requestId:crypto.randomUUID()});
  const before=(await call('/api/me',join.accessToken)).state;
  const rejected=await call('/api/trade',join.accessToken,{side:'BUY',code:'005930',qty:1,journal:{company:'좋은 회사입니다.',reason:'주가가 올라서 사요.'}});
  assert.equal(rejected.status,200,rejected.error);assert.equal(rejected.execution.journal.reward,0);const after=(await call('/api/me',join.accessToken)).state;assert.equal(after.cash,before.cash-rejected.execution.amount-rejected.execution.fee);assert.equal(after.transactions.length,before.transactions.length+1);
  for(const journal of [undefined,{company:"",reason:""},{company:"스마트폰 회사",reason:""}]){const buy=await call("/api/trade",join.accessToken,{side:"BUY",code:"005930",qty:1,journal});assert.equal(buy.status,200,buy.error);assert.equal(Number(buy.state.journalRewardTotal||0),0);}
  console.log("PASS: 답변 생략·공란·일부 작성 모두 매수 성공, 보상 없음");
  assert.equal((await call('/api/teacher/students?classCode='+code,join.accessToken)).status,401);
  console.log('PASS: 부실 답변도 보상 없이 매수, 학생의 교사 기록 접근 차단');
  const page=await fetch(base+'/');assert.ok((await page.text()).includes('journalCompany'));
  console.log('PASS: 배포 페이지의 학습 입력 확인');
}finally{
  for(const id of created){const result=await call(`/api/teacher/student/${id}/delete`,admin.token,{reason:'자동 AI 보상 배포 검증 완료'});assert.equal(result.status,200,'임시 계정 정리 실패');}
  console.log(`CLEANUP: 이번 점검 계정 ${created.length}개 삭제 완료`);
}
