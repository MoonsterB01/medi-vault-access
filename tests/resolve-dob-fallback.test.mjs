import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {validDob} from '../supabase/functions/_shared/patient-dob.ts';
import {matchesPatientScope,viewPermissions} from '../src/lib/patient-profile-scope.ts';
const code=stripTypeScriptTypes(readFileSync(new URL('../src/lib/resolve-patient-profile.ts',import.meta.url),'utf8').replace(/^import .*$/gm,'').replace(/^export /gm,''))+'\nresult=resolvePatientProfile;';
const uid='fixture-user';
function harness(dob,{linked=false,existing=false}={}){
  const posts=[];
  let row=existing?{id:'own',created_by:uid,hospital_id:null,dob:null}:null;
  const user={id:uid,email:'fixture@example.invalid',user_metadata:{dob,name:'Fictional'}};
  const supabase={auth:{getUser:async()=>({data:{user},error:null})},from(table){
      let payload; const q={select:()=>q,eq:()=>q,is:()=>q,maybeSingle:async()=>({data:table==='users'?{name:'Fictional'}:table==='family_access'?null:row,error:null}),insert:p=>{payload=p;posts.push(p);return q},single:async()=>({data:{id:'new',hospital_id:null,...payload},error:null})};return q;
  }};
  const ctx={supabase,validDob,matchesPatientScope,viewPermissions,result:null};
  vm.runInNewContext(code,ctx);
  return {posts,resolve:()=>ctx.result(uid,linked?'linked':null,()=>true,true)};
}
for(const [value,expected] of [[undefined,null],['2025-02-30',null],['2099-01-01',null],['1981-03-21','1981-03-21']]){
  test('fallback date '+String(value)+' becomes '+String(expected),async()=>{
    const h=harness(value); const result=await h.resolve();assert.equal(h.posts.length,1);assert.equal(result.dob,expected);assert.equal(result.created_by,uid);assert.equal(result.hospital_id,null);
  });
}
test('existing unknown DOB stays unchanged',async()=>{const h=harness('1981-03-21',{existing:true});assert.equal((await h.resolve()).dob,null);assert.equal(h.posts.length,0)});
test('missing linked profile cannot create fallback',async()=>{const h=harness('1981-03-21',{linked:true});await assert.rejects(h.resolve());assert.equal(h.posts.length,0)});
