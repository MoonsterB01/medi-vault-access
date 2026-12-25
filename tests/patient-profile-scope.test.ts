import assert from "node:assert/strict";
import test from "node:test";
import { patientProfileKey, matchesPatientScope, onlyPatientRows, viewPermissions, matchesSummary } from "../src/lib/patient-profile-scope.ts";
test("key is different for account, linked patient, and own selection",()=>{
  const own=patientProfileKey("a",null), family=patientProfileKey("a","b");
  assert.notEqual(own,family);assert.notEqual(family,patientProfileKey("c","b"));assert.notEqual(family,patientProfileKey("a","d"));
  assert.equal(own,patientProfileKey("a",null));
});
test("own profile must be personal and owned; linked profile must match exactly",()=>{
  const own={id:"p",created_by:"u",hospital_id:null};
  assert.ok(matchesPatientScope(own,"u",null));assert.ok(!matchesPatientScope({...own,hospital_id:"h"},"u",null));
  assert.ok(!matchesPatientScope(own,"other",null));assert.ok(matchesPatientScope(own,"other","p"));
  assert.ok(!matchesPatientScope(own,"u","other"));
});
test("mixed-patient medical rows fail closed",()=>{
  assert.deepEqual(onlyPatientRows([{patient_id:"a"}],"a"),[{patient_id:"a"}]);
  assert.throws(()=>onlyPatientRows([{patient_id:"a"},{patient_id:"b"}],"a"));
  assert.deepEqual(onlyPatientRows(null,"a"),[]);
});
test("view permission must be explicit and upload flags cannot be truthy strings",()=>{
  assert.equal(viewPermissions({view:"true"}),null);assert.equal(viewPermissions({upload:true}),null);
  assert.deepEqual(viewPermissions({view:true,upload:"true",appointments:true}),{view:true,upload:false,appointments:true});
});
test("summary must name exactly expected patient, not omit or mix identity",()=>{
  assert.ok(matchesSummary(null,"a"));assert.ok(matchesSummary({patientId:"a"},"a"));
  assert.ok(!matchesSummary({patientId:"b"},"a"));assert.ok(!matchesSummary({},"a"));
});
