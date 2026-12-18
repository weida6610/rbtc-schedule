// Run with node tests/booking.cjs. No network calls or production credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
process.env.TZ='Asia/Taipei';
const source = fs.readFileSync(__dirname+'/../gas_code.gs','utf8');
const props = {TG_BOT_TOKEN:'test',TG_GROUP_CHAT_ID:'-1'};
const store = {
  getProperty:k=>props[k],setProperty:(k,v)=>{props[k]=v},getProperties:()=>({...props}),deleteProperty:k=>delete props[k]
};
const calls = [],queue=[];
let events=[], fail=false;
const ctx = vm.createContext({
 PropertiesService:{getScriptProperties:()=>store},
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
 ContentService:{MimeType:{},createTextOutput:s=>({setMimeType:()=>s})},
 Logger:{log(){}},CacheService:{getScriptCache:()=>({get(){},put(){}})},
 CalendarApp:{getCalendarById:()=>fail ? null : {getEvents:()=>events}},
 Utilities:{DigestAlgorithm:{},Charset:{},computeDigest:(_,s)=>crypto.createHash('sha256').update(s).digest(),base64EncodeWebSafe:b=>b.toString('hex'),formatDate:d=>new Date(d.getTime()+8*3600000).toISOString().slice(0,16)},
 UrlFetchApp:{fetch:(_,opts)=>{
   const p=JSON.parse(opts.payload); calls.push(p);
   const response = queue.shift()||'ok';
   if(response==='timeout') throw Error('mock');
   const data = response==='ok'?{ok:true,result:{message_id:1,chat:{id:Number(p.chat_id)}}}:response==='bad'?{ok:true}:{ok:false};
   return {getResponseCode:()=>response==='400'?400:200,getContentText:()=>JSON.stringify(data)};
 }}
});
vm.runInContext(source,ctx);
const monday = ctx.weekStart(1).getTime();
const hr=3600000, day=24*hr;
function event(start,end,title) {
 return {getStartTime:()=>new Date(start),getEndTime:()=>new Date(end),isAllDayEvent:()=>!!title,getTitle:()=>title};
}
const grid=n=>ctx.buildGrid(ctx.getCoachEvents(n,1));
events=[event(monday,monday+2*day,'休'),event(monday+day,monday+2*day,'班表 14:00-15:15'),event(monday+6*day,monday+7*day,'休')];
assert.equal(grid('Apo')[0],'O'.repeat(28));
assert.equal(grid('Apo')[1].slice(9,13),'NFSS');
assert.equal(grid('Victor')[6].slice(0,7),'FFFFFSN');
assert.equal(grid('Rick')[6],'O'.repeat(28));
events=[event(monday+12*hr,monday+13*hr)];
assert.equal(grid('Victor')[0].slice(4,9),'FSBBF');
assert.equal(grid('Victor')[0].slice(-2),'FS');
events=Array.from({length:8},(_,i)=>event(monday+(i+11)*hr,monday+(i+12)*hr));
assert.equal(grid('Victor')[0].includes('F'),false);
assert.equal(grid('Apo')[0].includes('F'),true);
const make = (changes={})=>({id:crypto.randomBytes(16).toString('hex'),action:'book',coach:'Victor',start:String(monday+20*hr),name:'測試 <&>',phone:'0900000000',lineId:'test',...changes});
const send = p=>JSON.parse(ctx.doPost({parameter:p}));
const get = p=>JSON.parse(ctx.doGet({parameter:p}));
assert.equal(get(make()).status,'error');
assert.equal(send(make()).code,'unavailable');
events=[];
for (const v of [{coach:'constructor'},{coach:'unknown'},{phone:''},{id:'bad'},{name:' '},{action:'match',preference:' '},{start:'x'}]) assert.equal(send(make(v)).code,'invalid');
for (const t of [monday+20.25*hr,monday+22.5*hr,monday+21*day,Date.now()-hr]) assert.equal(send(make({start:String(t)})).code,'unavailable');
fail=true;
assert.equal(send(make()).code,'calendar');
assert.equal(get({action:'availability'}).coaches.Victor,null);
fail=false;
assert.equal(calls.length,0);
const a=make();
queue.push('400');
assert.equal(send(a).status,'error');
assert.equal(calls.length,1);
assert.equal(send(a).status,'ok');
assert.equal(calls.length,3);
assert.equal(send(a).status,'ok');
assert.equal(send({...a,name:'changed'}).code,'conflict');
assert.equal(get({action:'receipt',id:a.id}).status,'ok');
assert.equal(calls.length,3);
assert.equal(calls[0].parse_mode,undefined);
assert.ok(calls[0].text.includes('<&>'));
const b=make();
queue.push('ok','rejected');
assert.equal(send(b).status,'partial');
assert.equal(send(b).status,'ok');
assert.equal(calls.length,6);
assert.notEqual(calls[5].chat_id,'-1');
for(const status of ['bad','timeout']) {
 const c=make(); queue.push(status);
 const n=calls.length;
 assert.equal(send(c).status,'unknown'); assert.equal(send(c).status,'unknown');
 assert.equal(calls.length,n+1);
}
const lead=make({action:'match',preference:'每週二',phone:''});
const before=calls.length;
assert.equal(send(lead).status,'ok');
assert.equal(calls.length,before+1);
assert.equal(calls.at(-1).chat_id,'-1');
assert.match(calls.at(-1).text,/每週二/);
assert.doesNotMatch(calls.at(-1).text,/舊傷/);
assert.equal(send(make({coach:'Adam',start:String(monday+11*hr)})).coach,'skip');
for (const coach of ['Apo','Morgan']) {
  events=[];
  assert.equal(grid(coach)[0].slice(5,11),'NTTTTF');
  assert.equal(get({action:'availability',week:1,flex:'1'}).coaches[coach][0].slice(6,11),'TTTTF');
  assert.equal(get({action:'availability',week:1}).coaches[coach][0].slice(6,11),'FFFFF');
  const noon = make({coach,start:String(monday+12*hr),flex:'1'});
  const cross = make({coach,start:String(monday+13.5*hr),flex:'1'});
  events=[event(monday+14*hr,monday+15*hr)];
  assert.equal(grid(coach)[0].slice(8,11),'TSB');
  assert.equal(send(cross).code,'unavailable');
  events=[event(monday,monday+day,'休')];
  assert.equal(send(noon).code,'unavailable');
  events=[event(monday,monday+day,'12:00-23:00')];
  assert.equal(grid(coach)[0].slice(6,11),'FFFFF');
  assert.equal(send(noon).code,'shiftChanged');
  assert.equal(send({...noon,flex:'0'}).status,'ok');
  assert.doesNotMatch(calls.at(-1).text,/彈性/);
  events=[];
  queue.push('ok','rejected');
  assert.equal(send(cross).status,'partial');
  assert.match(calls.at(-2).text,/彈性預約待協調/);
  events=[event(monday,monday+day,'14-23')];
  assert.equal(send(cross).status,'ok');
  assert.equal(calls.at(-1).text,calls.at(-3).text);
  assert.equal(send(make({coach,start:String(monday+14*hr),flex:'0'})).status,'ok');
  assert.doesNotMatch(calls.at(-1).text,/彈性/);
}
events=[];
for (const coach of ['Victor','Adam','Rick','Verna']) assert.equal(grid(coach)[0].includes('T'),false);
assert.ok(!JSON.stringify(props).includes('測試'));
delete props.TG_BOT_TOKEN;
assert.equal(send(make()).code,'config');
console.log('OK: calendar rules, validation, fresh check, Telegram receipts, retry, matching, deduplication');
