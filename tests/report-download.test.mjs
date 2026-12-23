import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const source = stripTypeScriptTypes(readFileSync(new URL('../src/lib/storage.ts', import.meta.url), 'utf8')).replace(/^import[^\n]*\n/, '').replace(/\bexport\s+/g, '');
function harness(result, { failClick = false } = {}) {
  const calls = []; const timers=[];
  const anchor = {click() { calls.push(['click', this.href, this.download]); if(failClick)throw Error('click failed'); }, remove(){calls.push(['remove']);}};
  const context = vm.createContext({
    supabase:{storage:{from(bucket){calls.push(['bucket',bucket]);return {download:async path => {calls.push(['download',path]);return result;},createSignedUrl:()=>{throw Error('unexpected signed URL')}};}}},
    URL: {createObjectURL: data=>{calls.push(['create',data]);return 'blob:synthetic';}, revokeObjectURL: url=>calls.push(['revoke',url])},
    document:{createElement:tag=>{assert.equal(tag,'a');return anchor;}, body:{appendChild:node=>assert.equal(node,anchor)}},
    window:{setTimeout:(cb,ms)=>{assert.equal(ms,30000);timers.push(cb);}},
  });
  vm.runInContext(source+'\nthis.trigger=triggerDocumentDownload; this.get=downloadDocument;',context);
  return {calls,timers,trigger:context.trigger,get:context.get};
}
test('download authenticates via SDK and preserves exact original bytes and name',async()=>{const blob=new Blob([new Uint8Array([1,2,3,4])],{type:'application/pdf'});const h=harness({data:blob,error:null});await h.trigger('patient/report.pdf','report.pdf');assert.deepEqual(h.calls.slice(0,5),[['bucket','medical-documents'],['download','patient/report.pdf'],['create',blob],['click','blob:synthetic','report.pdf'],['remove']]);assert.equal(h.timers.length,1);h.timers[0]();assert.deepEqual(h.calls.at(-1),['revoke','blob:synthetic']);});
for(const [name,res] of [['missing',{data:null,error:{message:'404'}}],['revoked',{data:null,error:{message:'403'}}],['empty',{data:new Blob([]),error:null}],['no blob',{data:null,error:null}]]){
 test(name+' cannot download a fake report',async()=>{const h=harness(res);await assert.rejects(h.trigger('patient/report.pdf','report.pdf'),/Could not download/);assert.equal(h.calls.filter(c=>c[0]==='click'||c[0]==='create').length,0);});
}
test('failed browser click removes temporary anchor and releases URL',async()=>{const h=harness({data:new Blob(['test']),error:null},{failClick:true});await assert.rejects(h.trigger('patient/report.pdf','report.pdf'),/click failed/);assert.deepEqual(h.calls.at(-1),['remove']);h.timers[0]();assert.deepEqual(h.calls.at(-1),['revoke','blob:synthetic']);});
