import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
const js=stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/delete-personal-report/index.ts',import.meta.url),'utf8').replace(/^import[^\n]+\n/gm,''));
const actor='00000000-0000-4000-8000-000000000001', doc='00000000-0000-4000-8000-000000000002', path=actor+'/QA-delete-original.png';
function harness({caller={userId:actor,isServiceRole:false},job={status:'pending',bucket:'medical-documents',file_path:path},removeError=null,finalStatus='complete',finalError=null}={}){
 let handler,calls=[];
 const admin={rpc:async(name,args)=>{calls.push([name,args]);return name==='reserve_report_deletion'?{data:job,error:null}:{data:finalStatus,error:finalError}},storage:{from:bucket=>({remove:async paths=>{calls.push(['remove',bucket,paths]);return {error:removeError}}})}};
 vm.runInNewContext(js,{Deno:{serve:f=>handler=f,env:{get:k=>k}},authenticateRequest:async()=>caller,createClient:()=>admin,Response,console});
 return {calls,call:async(body={documentId:doc})=>{let r=await handler({method:'POST',json:async()=>body});return {status:r.status,body:await r.json()}}};
}
test('client actor and path ignored; storage only deletes reserved exact path before finalize',async()=>{let h=harness();let r=await h.call({documentId:doc,actor:'spoof',file_path:'wrong'});assert.deepEqual(r,{status:200,body:{status:'complete'}});assert.equal(h.calls[0][1].p_actor,actor);assert.deepEqual(h.calls[1].slice(0,2),['remove','medical-documents']);assert.deepEqual(Array.from(h.calls[1][2]),[path]);assert.equal(h.calls[2][0],'finalize_report_deletion');});
test('nonowner, unsafe and completed jobs never touch storage',async()=>{for(const [status,code] of [['not_found',404],['requires_review',409],['complete',200]]){let h=harness({job:{status}});assert.equal((await h.call()).status,code);assert.equal(h.calls.length,1);}});
test('storage failure preserves pending job and never finalizes',async()=>{let h=harness({removeError:{message:'temporary'}});assert.equal((await h.call()).status,202);assert.equal(h.calls.length,2);});
test('storage success alone cannot mark complete',async()=>{let h=harness({finalStatus:'pending'});assert.equal((await h.call()).status,202);assert.equal(h.calls.length,3);h=harness({finalError:{message:'temporary'}});assert.equal((await h.call()).status,202);});
test('invalid job path, bucket, invalid request, service role and unauthenticated caller fail closed',async()=>{for(const job of [{status:'pending',bucket:'other',file_path:path},{status:'pending',bucket:'medical-documents',file_path:actor+'/../x'}]){let h=harness({job});assert.equal((await h.call()).status,202);assert.equal(h.calls.length,1);}for(const caller of [null,{isServiceRole:true,userId:null}]){let h=harness({caller});assert.equal((await h.call()).status,401);assert.equal(h.calls.length,0);}let h=harness();assert.equal((await h.call({documentId:'bad'})).status,400);assert.equal(h.calls.length,0);});
