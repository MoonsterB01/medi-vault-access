import assert from "node:assert/strict";
import test from "node:test";
import { unzipSync, strFromU8 } from "fflate";
import { archiveName, makeOriginalsZip, prepareOriginals, sameRow, unavailableReason, validateSelection, verifyPrepared, type OriginalRow } from "../src/lib/owned-originals-export.ts";

const identity = { userId: "owner", patientId: "00000000-0000-4000-8000-000000000111" };
const png = new Uint8Array([137,80,78,71,13,10,26,10,42,9,0]);
const blob = () => new Blob([png], {type:"image/png"});
const make = (n = 1, extra = {}): OriginalRow => ({
  id: "00000000-0000-4000-8000-" + String(n).padStart(12,"0"),
  patient_id: identity.patientId, uploaded_by: identity.userId, filename: "same.png",
  file_path: identity.patientId + "/some-safe-file-" + n + ".png",
  file_size: png.length, content_type: "image/png", uploaded_at: null, file_hash: null, ...extra
});
const io = (rows: OriginalRow[], changed = {}) => ({
  checkIdentity: async () => {},
  refresh: async (ids:string[]) => rows.filter(r=>ids.includes(r.id)),
  download: async () => blob(),
  isCancelled: () => false, ...changed
});
test("two same-name reports have unique filenames, exact bytes and manifest", async()=>{
  const rows=[make(1),make(2)], entries=await prepareOriginals(rows,identity,io(rows));
  await verifyPrepared(entries,io(rows));
  const files=unzipSync(makeOriginalsZip(entries));
  assert.equal(Object.keys(files).length,4); for(const row of rows) assert.deepEqual(files[archiveName(row)],png);
  const manifest=JSON.parse(strFromU8(files["manifest.json"]));
  assert.equal(manifest.reports.length,2);assert.equal(manifest.status,"complete selection");
});
test("owner, patient and path are independently checked",()=>{
  for(const row of [make(1,{uploaded_by:"helper"}),make(2,{patient_id:"other"}),make(3,{file_path:"other/x.png"}),make(4,{file_path:identity.patientId+"/../x.png"}),make(5,{file_path:identity.patientId+"/%2e.png"}),make(6,{file_path:identity.patientId+"/..\\x.png"})]) {
    assert.ok(unavailableReason(row,identity)); assert.throws(()=>validateSelection([row],identity));
  }
});
test("unsafe names are safe to extract, unsupported type denied",()=>{
  assert.match(archiveName(make(1,{filename:"../../CON\n报告.png"})),/^reports\/[a-f0-9-]+-[a-zA-Z0-9._-]+\.png$/);
  assert.ok(unavailableReason(make(1,{content_type:"__proto__"}),identity));
});
test("selection bounds, duplicate IDs, missing size rejected",()=>{
  for(const rows of [[],[make(),make()],Array.from({length:26},(_,n)=>make(n)),
    Array.from({length:6},(_,n)=>make(n,{file_size:20*1024*1024})),[make(1,{file_size:null})]]) assert.throws(()=>validateSelection(rows,identity));
});
test("missing bytes or wrong headers make a partial export not false success",async()=>{
  const a=make(1),b=make(2),c=make(3),rows=[a,b,c];
  const entries=await prepareOriginals(rows,identity,io(rows,{download:async(path:string)=>{
    if(path===b.file_path) throw new Error("missing");
    return path===c.file_path ? new Blob([new Uint8Array(png.length)],{type:"image/png"}):blob();
  }}));
  assert.equal(entries.filter(e=>e.bytes).length,1);
  const files=unzipSync(makeOriginalsZip(entries));
  const manifest=JSON.parse(strFromU8(files["manifest.json"]));
  assert.equal(manifest.status,"partial"); assert.deepEqual(manifest.reports.map((e:any)=>e.included),[true,false,false]);
  assert.equal(Object.keys(files).length,3);
});
test("declared hash mismatch and all-unavailable block archive",async()=>{
  const row=make(1,{file_hash:"a".repeat(64)});
  const entries=await prepareOriginals([row],identity,io([row]));
  assert.equal(entries[0].bytes,undefined);assert.throws(()=>makeOriginalsZip(entries));
});
test("cancelled after read does not prepare an archive",async()=>{
  const row=make();let cancelled=false;
  await assert.rejects(prepareOriginals([row],identity,io([row],{download:async()=>{cancelled=true;return blob()},isCancelled:()=>cancelled})),/cancelled/);
});
test("changed metadata or auth aborts finalization",async()=>{
  const row=make();const entries=await prepareOriginals([row],identity,io([row]));
  assert.equal(sameRow(row,{...row,filename:"changed"}),false);
  await assert.rejects(verifyPrepared(entries,io([{...row,filename:"changed"}])),/changed/);
  await assert.rejects(verifyPrepared(entries,io([row],{checkIdentity:async()=>{throw new Error("signed out")}})),/signed out/);
});
