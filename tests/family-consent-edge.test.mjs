import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
const source=readFileSync(new URL('../supabase/functions/link-family-access/index.ts',import.meta.url),'utf8').replace(/^import[^\n]+\n/,'');
const js=stripTypeScriptTypes(source);
const owner='00000000-0000-4000-8000-000000000001', helper='00000000-0000-4000-8000-000000000002', rid='00000000-0000-4000-8000-000000000003';
function harness({actor=owner, confirmed=true, pendingOwner=owner, requesterConfirmed=true, rpcDecision=true}={}) {
  let handler, calls=[];
  const client={
    auth:{
      getUser: async()=>({data:{user:actor?{id:actor,email:'fictional@example.invalid',email_confirmed_at:confirmed?'2026-01-01':null}:null},error:actor?null:{}}),
      admin:{getUserById:async(id)=>({data:{user:{id,email:'requester@example.invalid',email_confirmed_at:requesterConfirmed?'2026-01-01':null}},error:null})}
    },
    rpc:async(name,args)=>{calls.push([name,args]);return {data:name==='pending_family_consent'?[{request_id:rid,patient_id:owner,requester_id:helper,requester_name:'Synthetic helper',requested_at:'2026-01-01'}]:name==='decide_family_consent'?rpcDecision:null,error:null}},
    from:()=>{let conditions={};let query={select:()=>query,eq:(k,v)=>{conditions[k]=v;return query},maybeSingle:async()=>({data:conditions.owner_id===pendingOwner&&conditions.id===rid?{requester_id:helper}:null,error:null})};return query}
  };
  vm.runInNewContext(js,{Deno:{serve:f=>handler=f,env:{get:k=>k}},createClient:()=>client,Response,console});
  return {calls,send: async(body,{auth=true,method='POST'}={})=>{let res=await handler({method,headers:{get:()=>auth?'Bearer synthetic':null},json:async()=>body});return {status:res.status,body:await res.json()}}};
}
test('request only, actor is authenticated identity, response contains no patient details',async()=>{let h=harness({actor:helper});let r=await h.send({shareable_id:'SYNTHETIC',p_actor:owner,action:'request'});assert.equal(r.status,200);assert.deepEqual(r.body,{success:true,status:'request_submitted'});assert.equal(h.calls[0][0],'request_family_consent');assert.equal(h.calls[0][1].p_actor,helper)});
test('unauthenticated and unconfirmed requester blocked',async()=>{let h=harness();assert.equal((await h.send({action:'request',shareable_id:'SYNTHETIC'},{auth:false})).status,401);let u=harness({confirmed:false});assert.equal((await u.send({action:'request',shareable_id:'SYNTHETIC'})).status,403);assert.equal(u.calls.length,0)});
test('owner pending list contains confirmed requester email, no requester UUID',async()=>{let h=harness();let r=await h.send({action:'pending',p_actor:helper});assert.equal(h.calls[0][1].p_actor,owner);assert.equal(r.body.requests[0].requester_email,'requester@example.invalid');assert.equal(r.body.requests[0].requester_id,undefined)});
test('nonowner cannot approve even with a spoofed actor',async()=>{let h=harness({actor:helper});let r=await h.send({action:'decide',request_id:rid,approve:true,upload:true,appointments:true,p_actor:owner});assert.equal(r.status,409);assert.equal(h.calls.length,0)});
test('approval selects permissions and passes authenticated owner only',async()=>{let h=harness();let r=await h.send({action:'decide',request_id:rid,approve:true,upload:false,appointments:true,p_actor:helper});assert.equal(r.status,200);let a=h.calls[0];assert.equal(a[0],'decide_family_consent');assert.equal(a[1].p_actor,owner);assert.equal(a[1].p_upload,false);assert.equal(a[1].p_appointments,true)});
test('unconfirmed requester cannot receive approval',async()=>{let h=harness({requesterConfirmed:false});assert.equal((await h.send({action:'decide',request_id:rid,approve:true,upload:false,appointments:false})).status,409);assert.equal(h.calls.length,0)});
test('decline delegates authenticated decision and stale request returns error',async()=>{let h=harness({rpcDecision:false});assert.equal((await h.send({action:'decide',request_id:rid,approve:false,upload:false,appointments:false})).status,409);assert.equal(h.calls[0][1].p_approve,false)});
test('invalid request types/permissions rejected',async()=>{let h=harness();assert.equal((await h.send({action:'decide',request_id:rid,approve:true,upload:'true',appointments:false})).status,400);assert.equal((await h.send({action:'request',shareable_id:123})).status,400);assert.equal((await h.send({action:'unknown'})).status,400);assert.equal(h.calls.length,0)});

test('old client without action cannot misinterpret pending as grant',async()=>{const h=harness();assert.equal((await h.send({shareable_id:'SYNTHETIC'})).status,409);assert.equal(h.calls.length,0)});

test('active helper identities are scoped to a caller-owned patient and active links', async () => {
  let handler, calls=[];
  const run=async actor=>{
    const caller={
      auth:{getUser:async()=>({data:{user:{id:actor}},error:null})},
      from:table=>{
        let filters={};
        const query={select:()=>query,eq:(k,v)=>{filters[k]=v;return query},
          maybeSingle:async()=>({data:table==='patients' && filters.id===owner && filters.created_by===owner?{id:owner}:null,error:null}),
          is:async(k,v)=>{assert.equal(table,'family_access');assert.deepEqual(filters,{patient_id:owner,is_active:true});assert.equal(k,'revoked_at');assert.equal(v,null);return {data:[{id:rid,family_user_id:helper,granted_at:'2026-01-01',permissions:{view:true}}],error:null}}};
        return query;
      }
    };
    const admin={auth:{admin:{getUserById:async id=>{calls.push(id);return {data:{user:{id,email:'helper@example.invalid',email_confirmed_at:'2026-01-01'}},error:null}}}},
      from:table=>{assert.equal(table,'users');const query={select:()=>query,eq:(k,v)=>{assert.equal(k,'id');assert.equal(v,helper);return query},maybeSingle:async()=>({data:{name:'QA helper'},error:null})};return query}};
    let n=0;
    vm.runInNewContext(js,{Deno:{serve:f=>handler=f,env:{get:k=>k}},createClient:()=>n++===0?caller:admin,Response,console});
    let response=await handler({method:'POST',headers:{get:()=> 'Bearer synthetic'},json:async()=>({action:'helpers',patient_id:owner,p_actor:owner})});
    return {status:response.status,body:await response.json()};
  };
  assert.equal((await run(helper)).status,403);
  assert.equal(calls.length,0);
  let r=await run(owner);assert.equal(r.status,200);assert.deepEqual(calls,[helper]);assert.equal(r.body.helpers[0].family_user.email,'helper@example.invalid');assert.equal(r.body.helpers[0].family_user.name,'QA helper');
});
