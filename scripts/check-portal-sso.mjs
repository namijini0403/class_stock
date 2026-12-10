import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../server.js',import.meta.url),'utf8');
const chunk=source.slice(source.indexOf('async function getTeacherActor(req) {'),source.indexOf('/** DB 기반 학생 계정 상태'));
const ctx=vm.createContext({crypto,verifyToken:()=>null,TEACHER_ID_RE:/^[0-9a-f-]{36}$/i});vm.runInContext(chunk,ctx);
for(const role of ['principal','vice','admin']){
 const actor=await ctx.getTeacherActor({portalUser:{email:role+'@example.invalid',role,label:'관리자'}});
 assert.equal(actor.role,'admin');assert.equal(ctx.actorClassCode(actor,'class-b'),'CLASS-B');
 for(const class_code of ['CLASS-A','CLASS-B'])assert.equal(ctx.actorCanManageStudent(actor,{class_code}),true);
}
assert.equal(await ctx.getTeacherActor({headers:{authorization:'Bearer forged','x-portal-user':'admin'}}),null);
assert.equal(await ctx.getTeacherActor({headers:{},portalUser:{email:'student@example.invalid',role:'student'}}),null);
assert.equal(ctx.actorCanManageStudent({role:'teacher',classCode:'CLASS-A'},{class_code:'CLASS-B'}),false);
console.log('PASS: portal administrators access every class; forged headers and student roles denied; class scope retained');
