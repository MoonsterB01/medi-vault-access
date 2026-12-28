import {test} from "node:test";
import assert from "node:assert/strict";
import {makeVisitHtml, selectedReports, verifyVisitRows, uploadDate, canCheckOriginal, originalStatusLabel, MAX_CHECK_BYTES, MAX_PRINT_LABEL, normalizePrintLabel} from "../src/lib/visit-pack.ts";
const row = {id:"a",patient_id:"p",filename:"रिपोर्ट <script>alert('bad')</script>.pdf",file_path:"p/a.pdf",file_size:10,document_type:"lab_report",uploaded_at:"2026-12-24T23:00:00Z"};
test("selection stays within exact patient and has bounded unique IDs",()=>{
 assert.deepEqual(selectedReports([row],["a"],"p"),[row]);
 assert.throws(()=>selectedReports([row],["a"],"other"));
 assert.throws(()=>selectedReports([row],["a","a"],"p"));
 assert.throws(()=>selectedReports([row],[],"p"));
 assert.throws(()=>selectedReports([row],Array.from({length:9},(_,i)=>String(i)),"p"));
});
test("changed, removed or wrong patient rows fail closed",()=>{
 verifyVisitRows([row],[{...row}]);
 assert.throws(()=>verifyVisitRows([row],[]));
 assert.throws(()=>verifyVisitRows([row],[{...row,patient_id:"other"}]));
 assert.throws(()=>verifyVisitRows([row],[{...row,file_path:"p/b.pdf"}]));
 assert.throws(()=>verifyVisitRows([{...row,description:"old"}],[{...row,description:"changed"}]));
});
test("index escapes HTML, keeps Unicode, explicitly labels uploads and missing originals",()=>{
 const out=makeVisitHtml("<img src='remote'>","2026-12-25","<script>oops</script>",[{report:row,status:"not_verified"}],"2026-12-25T07:00:00Z");
 assert.ok(out.includes("रिपोर्ट"));assert.ok(out.includes("&lt;script&gt;"));
 assert.ok(!out.includes("<script>"));assert.ok(!out.includes("<img"));
 assert.ok(out.includes("Original could not be verified when checked"));
 assert.ok(out.includes("Upload dates are not clinical report dates"));
 assert.ok(out.includes("25 Dec 2026"));assert.ok(!out.includes("p/a.pdf"));
 assert.equal(uploadDate(null),"Not recorded");
});

test("retrieval labels distinguish unchecked paths or sizes from failed downloads",()=>{
 assert.ok(canCheckOriginal(row,"p"));
 assert.ok(!canCheckOriginal({...row,file_path:"other/a.pdf"},"p"));
 assert.ok(!canCheckOriginal({...row,file_path:"p/nested/a.pdf"},"p"));
 assert.ok(!canCheckOriginal({...row,file_path:"p/.."},"p"));
 assert.ok(!canCheckOriginal({...row,file_size:MAX_CHECK_BYTES+1},"p"));
 assert.ok(!canCheckOriginal({...row,file_size:null},"p"));
 assert.match(originalStatusLabel("not_checked"),/not checked/);
 assert.match(originalStatusLabel("not_verified"),/could not be verified/);
 assert.match(originalStatusLabel("retrieved"),/retrieved/);
});
test("same-title reports keep selection order, distinct timestamps, and source identities",()=>{
 const first={...row,filename:"रक्त जाँच.pdf",uploaded_at:"2026-11-01T08:00:00Z"};
 const second={...first,id:"b",file_path:"p/b.pdf",uploaded_at:"2026-12-01T10:00:00Z"};
 assert.deepEqual(selectedReports([first,second],["b","a"],"p"),[second,first]);
 const html=makeVisitHtml("QA Patient","2026-12-25","Which prior report?",[{report:second,status:"retrieved"},{report:first,status:"not_verified"}],"2026-12-25T07:00:00Z");
 assert.ok(html.includes("QA Patient")); assert.ok(html.includes("Which prior report?"));
 assert.ok(html.indexOf(uploadDate(second.uploaded_at))<html.indexOf(uploadDate(first.uploaded_at)));
 assert.ok(html.includes("index only, not the original files"));
 assert.ok(!html.includes("p/b.pdf"));assert.ok(!html.includes("p/a.pdf"));
});

test("identical upload labels remain distinguishable by explicit private print labels; saved descriptions stay screen-only",()=>{
 const first={...row,filename:"Same.pdf",description:"Unverified sensitive note one",uploaded_at:"2026-11-01T08:00:01Z"};
 const second={...first,id:"b",file_path:"p/b.pdf",description:"Unverified sensitive note two",uploaded_at:"2026-11-01T08:00:59Z"};
 assert.equal(uploadDate(first.uploaded_at),uploadDate(second.uploaded_at));
 const html=makeVisitHtml("QA","", "",[{report:first,status:"retrieved",printLabel:"  9 Nov <script>bad</script>  "},{report:second,status:"retrieved",printLabel:"23 Nov"}],"2026-12-25T07:00:00Z");
 assert.ok(html.includes("My report label (not verified): 9 Nov &lt;script&gt;bad&lt;/script&gt;"));
 assert.ok(html.includes("My report label (not verified): 23 Nov"));
 assert.ok(!html.includes("Unverified sensitive note")); assert.ok(!html.includes("<script>")); assert.ok(!html.includes("p/b.pdf"));
 const without=makeVisitHtml("QA","","",[{report:first,status:"retrieved"},{report:second,status:"not_verified",printLabel:"  "}],"2026-12-25T07:00:00Z");
 assert.ok(!without.includes("My report label"));assert.ok(!without.includes("Unverified sensitive note"));
 assert.equal(normalizePrintLabel("x".repeat(100)).length,MAX_PRINT_LABEL);
 assert.equal(normalizePrintLabel("  "),"");
});
