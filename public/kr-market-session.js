'use strict';

// KRX regular session only; excludes after-hours and NXT.
// Annual closures: https://open.krx.co.kr/contents/MKD/01/0110/01100305/MKD01100305.jsp
// Update this calendar when KRX announces annual or temporary schedule changes.
const KrMarketSession=(()=>{
  const holidays={2026:new Set([
    '01-01','02-16','02-17','02-18','03-02','05-01','05-05','05-25',
    '06-03','07-17','08-17','09-24','09-25','10-05','10-09','12-25','12-31',
  ])};
  const specialHours={
    '2026-01-02':{open:600,close:930,label:'새해 첫 거래일'},
    '2026-11-19':{open:600,close:990,label:'수능일 변경 시간'},
  };
  const time=minutes=>`${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`;
  function status(nowMs=Date.now()){
    const kst=new Date(nowMs+9*60*60*1000),date=kst.toISOString().slice(0,10);
    const year=kst.getUTCFullYear(),weekday=kst.getUTCDay(),minutes=kst.getUTCHours()*60+kst.getUTCMinutes();
    const schedule=specialHours[date]||{open:540,close:930,label:''};
    const hours=`${time(schedule.open)}~${time(schedule.close)} (한국시간)`,calendarKnown=Boolean(holidays[year]);
    let state,message;
    if(weekday===0||weekday===6){state='holiday';message='주말이라 한국 정규장이 쉬어요.';}
    else if(holidays[year]?.has(date.slice(5))){state='holiday';message='오늘은 한국 정규장 휴장일이에요.';}
    else if(!calendarKnown){state='unknown';message='한국 정규장 일정 확인이 필요해요. 올해 휴장일·변경 시간이 아직 등록되지 않았어요.';}
    else if(minutes<schedule.open){state='preopen';message=`아직 한국 정규장이 열리기 전이에요. ${time(schedule.open)}에 시작해요.`;}
    else if(minutes>=schedule.close){state='closed';message=`한국 정규장이 닫혔어요. 오늘 ${time(schedule.close)}에 마감했어요.`;}
    else{state='open';message=`한국 정규장 운영시간이에요. ${time(schedule.close)}에 마감해요.`;}
    return {state,message,hours,date,calendarKnown,scheduleLabel:schedule.label};
  }
  return {status};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=KrMarketSession;
