import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
const raw=readFileSync(new URL('../supabase/functions/generate-patient-summary/index.ts',import.meta.url),'utf8').replace(/^import[^\n]+\n/gm,'');
const js=stripTypeScriptTypes(raw);
const owner='00000000-0000-4000-8000-000000000001', other='00000000-0000-4000-8000-000000000002', ownDoc='00000000-0000-4000-8000-000000000101', otherDoc='00000000-0000-4000-8000-000000000102', nonexistent='00000000-0000-4000-8000-000000000103';
function harness({authenticated=true,owns=true,dbError=false, missingDob=false}={}) {
 let handler,reads=[],writes=[],ai=0;
 const docs=[{id:ownDoc,patient_id:owner,extracted_entities:missingDob?{patientInfo:{dob:"1980-01-01"}}:{}},{id:otherDoc,patient_id:other,extracted_entities:{diagnoses:[{name:'SYNTHETIC NEVER COPY',confidence:1,classification:'confirmed_diagnosis'}]}}];
 const client={from:table=>{
   const filters={};let fields;
   const result=()=>{
     if(table==='documents'&&filters.id) {
       reads.push({table,filters:{...filters},fields});
       if(dbError)return {data:null,error:{message:'synthetic database error'}};
       return {data:docs.find(d=>d.id===filters.id&&d.patient_id===filters.patient_id)||null,error:null};
     }
     if(table==='patients')return {data:{name:'QA owner',dob:missingDob?null:'1980-01-01',gender:'other'},error:null};
     if(table==='patient_summaries')return {data:null,error:null};
     return {data:[],error:null};
   };
   const q={select:f=>{fields=f;return q},eq:(k,v)=>{filters[k]=v;return q},not:()=>q,is:()=>q,order:async()=>result(),maybeSingle:async()=>result(),single:async()=>result(),then:(resolve,reject)=>Promise.resolve(result()).then(resolve,reject),upsert:async data=>{writes.push({table,data});return {data:null,error:null}},insert:async data=>{writes.push({table,data});return {data:null,error:null}},update:()=>{throw Error('unexpected update')}};
   return q;
 }};
 vm.runInNewContext(js,{serve:f=>handler=f,createClient:()=>client,Deno:{env:{get:()=>undefined}},authenticateRequest:async()=>authenticated?{userId:owner}:null,assertOwnsPatient:async(_c,_actor,p)=>owns&&p===owner,unauthorized:()=>new Response('',{status:401}),forbidden:()=>new Response('',{status:403}),Response,console,fetch:()=>{ai++;throw Error('AI must not run in QA')}});
 return {reads,writes,get ai(){return ai},call:async body=>{const r=await handler({method:'POST',json:async()=>body});return {status:r.status,body:await r.text()}}};
}
test('foreign document returns same generic not-found as nonexistent ID before any write or AI',async()=>{const h=harness();let foreign=await h.call({patientId:owner,documentId:otherDoc});let missing=await h.call({patientId:owner,documentId:nonexistent});assert.equal(foreign.status,404);assert.deepEqual(foreign,missing);assert.equal(h.reads[0].filters.patient_id,owner);assert.equal(h.writes.length,0);assert.equal(h.ai,0);assert.ok(!foreign.body.includes('SYNTHETIC'));});
test('own document is scoped to target patient and produces same-patient summary',async()=>{const h=harness();let r=await h.call({patientId:owner,documentId:ownDoc});assert.equal(r.status,200);assert.equal(h.reads[0].filters.patient_id,owner);assert.equal(h.writes.length,1);assert.equal(h.writes[0].table,'patient_summaries');assert.equal(h.writes[0].data.patient_id,owner);assert.equal(h.ai,0);});
test('no document remains supported for profile summary refresh',async()=>{const h=harness();let r=await h.call({patientId:owner});assert.equal(r.status,200);assert.equal(h.reads.length,0);assert.equal(h.writes[0].data.patient_id,owner);});
test('unauthenticated or unauthorized patient requests cannot read or write',async()=>{let h=harness({authenticated:false});assert.equal((await h.call({patientId:owner,documentId:ownDoc})).status,401);assert.equal(h.reads.length,0);h=harness();assert.equal((await h.call({patientId:other,documentId:otherDoc})).status,403);assert.equal(h.reads.length,0);assert.equal(h.writes.length,0);});
test('invalid IDs and errors fail closed',async()=>{let h=harness();assert.equal((await h.call({patientId:{},documentId:ownDoc})).status,400);assert.equal((await h.call({patientId:owner,documentId:{}})).status,400);assert.equal(h.reads.length,0);h=harness({dbError:true});assert.equal((await h.call({patientId:owner,documentId:ownDoc})).status,500);assert.equal(h.writes.length,0);});

test('unverified extracted date is never written into an unknown patient DOB',async()=>{const h=harness({missingDob:true});const r=await h.call({patientId:owner,documentId:ownDoc});assert.equal(r.status,200);assert.equal(h.writes.length,1);assert.equal(h.writes[0].table,'patient_summaries');assert.equal(h.writes[0].data.summary.patientInfo.dob,null);});
