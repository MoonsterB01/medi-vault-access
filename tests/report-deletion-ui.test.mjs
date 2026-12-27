import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const source=stripTypeScriptTypes(readFileSync(new URL('../src/lib/reportDeletion.ts',import.meta.url),'utf8')).replace(/^import[^\n]*\n/,'').replace(/\bexport\s+/g,'');
function harness(handler) {
 const calls=[];
 const c=vm.createContext({supabase:{functions:{invoke:async(name,opts)=>{calls.push([name,opts.body.documentId]);return handler();}}}});
 vm.runInContext(source+'\nthis.del=requestReportDeletion;this.can=canRequestReportDeletion;',c);
 return {calls,del:c.del,can:c.can};
}
test('owner, self-uploaded personal report only; mismatched profiles fail closed',()=>{
 const {can}=harness(()=>{});
 const doc={id:'test',patient_id:'p1',uploaded_by:'u1'};
 const p={id:'p1',created_by:'u1',hospital_id:null};
 assert.equal(can(doc,p,'u1'),true);
 assert.equal(can(doc,p,'u2'),false);
 assert.equal(can({...doc,uploaded_by:'u2'},p,'u1'),false);
 assert.equal(can(doc,{...p,id:'p2'},'u1'),false);
 assert.equal(can(doc,{...p,hospital_id:'hospital'},'u1'),false);
 assert.equal(can(doc,{...p,hospital_id:undefined},'u1'),false);
 assert.equal(can(doc,p,null),false);
});
for(const [name,handler,expected] of [
 ['complete',()=>({data:{status:'complete'},error:null}),'complete'],
 ['pending',()=>({data:{status:'pending'},error:null}),'pending'],
 ['review',()=>({data:null,error:{context:new Response(JSON.stringify({status:'requires_review'}),{status:409})}}),'requires_review'],
 ['foreign',()=>({data:null,error:{context:new Response('',{status:404})}}),'unconfirmed'],
 ['transport',()=>{throw Error('network')},'unconfirmed'],
 ['fake success',()=>({data:{success:true},error:null}),'unconfirmed'],
 ['malformed 409',()=>({data:null,error:{context:new Response('error',{status:409})}}),'unconfirmed'],
]){
 test(name,async()=>{const h=harness(handler);assert.equal(await h.del('test'),expected);assert.deepEqual(h.calls,[['delete-personal-report','test']]);});
}
