import { useLayoutEffect, useRef, useState } from "react";
import { FileText, Loader2, Printer } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { resolvePatientProfile, verifyFamilyView } from "@/lib/resolve-patient-profile";
import { downloadDocument } from "@/lib/storage";
import { type VisitReport, type CheckedReport, type OriginalStatus, canCheckOriginal, selectedReports, verifyVisitRows, uploadDate, makeVisitHtml, MAX_VISIT_REPORTS, MAX_PRINT_LABEL, normalizePrintLabel } from "@/lib/visit-pack";

const FIELDS = "id,patient_id,filename,file_path,file_size,document_type,uploaded_at,description";
export function VisitPack({userId, linkedId, patient, documents}: {
  userId: string; linkedId: string | null; patient: {id:string;name:string}; documents: VisitReport[];
}) {
  const [open,setOpen] = useState(false);
  const [ids,setIds] = useState<string[]>([]);
  // Labels exist only in this local prepared pack; saved descriptions are never printed automatically.
  const [printLabels,setPrintLabels] = useState<Record<string,string>>({});
  const [label,setLabel] = useState(patient.name);
  const [date,setDate] = useState("");
  const [questions,setQuestions] = useState("");
  const [checked,setChecked] = useState<CheckedReport[] | null>(null);
  const [checkedAt,setCheckedAt] = useState("");
  const [previewLoaded,setPreviewLoaded] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [message,setMessage] = useState("");
  const active = useRef(false);
  const version = useRef(0);
  const printable = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(()=>{active.current=true;return()=>{active.current=false;version.current++;}},[]);
  const current = (run:number)=>active.current && version.current===run;
  const cancel = ()=>{version.current++;setBusy(false);setChecked(null);setPreviewLoaded(false);setCheckedAt("");setError("");setMessage("");};
  const verify = async (run:number, expected:VisitReport[])=>{
    const p=await resolvePatientProfile(userId,linkedId,()=>current(run));
    if (p.id!==patient.id || p.name!==patient.name || !current(run)) throw new Error("The selected profile changed. Start again.");
    const {data,error:readError}=await supabase.from("documents").select(FIELDS).eq("patient_id",patient.id).in("id",expected.map(r=>r.id));
    if (readError || !current(run)) throw new Error("Could not verify selected reports.");
    verifyVisitRows(expected,data??[]);
    if (linkedId) await verifyFamilyView(userId,linkedId);
    if (!current(run)) throw new Error("Profile changed.");
  };
  const prepare = async()=>{
    if (busy) return;
    const run=++version.current;setBusy(true);setError("");setMessage("");setChecked(null);setPreviewLoaded(false);setCheckedAt("");
    try {
      const selection=selectedReports(documents,ids,patient.id);
      await verify(run,selection);
      const items:CheckedReport[]=[];
      for(const report of selection){
        if(!current(run))return;
        let status:OriginalStatus="not_checked";
        // Only probe a report whose stored path is explicitly under the selected patient.
        // Bound memory and traffic; don't retain original bytes in the pack.
        if(canCheckOriginal(report,patient.id)){
          status="not_verified";
          try{const blob=await downloadDocument(report.file_path);if(blob.size===report.file_size)status="retrieved";}catch{/* retrieval could not be verified */}
        }
        items.push({report,status,printLabel:normalizePrintLabel(printLabels[report.id])});
      }
      await verify(run,selection);
      if(current(run)){setCheckedAt(new Date().toISOString());setChecked(items);}
    }catch(e){if(current(run))setError(e instanceof Error?e.message:"Could not prepare visit pack.");}
    finally{if(current(run))setBusy(false);}
  };
  const save=async(print:boolean)=>{
    if(!checked || busy)return;
    const run=++version.current;setBusy(true);setError("");setMessage("");
    try{
      await verify(run,checked.map(x=>x.report));
      if(!current(run))return;
      // Availability was checked at preparation; permission + row identity rechecked now.
      if(print){
        try {
          if(!previewLoaded || !printable.current?.contentWindow)throw new Error("Preview not ready.");
          printable.current.contentWindow.focus();printable.current.contentWindow.print();
          setMessage("Print requested. If no print dialog appears, save the private HTML copy and open it in your browser to print.");
        } catch {
          setMessage("Browser printing is unavailable. Save the private HTML copy and open it to print.");
        }
      }else{
        const url=URL.createObjectURL(new Blob([makeVisitHtml(label,date,questions,checked,checkedAt)],{type:"text/html;charset=utf-8"}));
        const link=document.createElement("a");link.href=url;link.download="MediVault-visit-pack.html";document.body.appendChild(link);
        try{link.click();}finally{link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);}
        setMessage("Private HTML copy requested. Open it to print, or save as PDF.");
      }
    }catch(e){if(current(run)){setChecked(null);setError(e instanceof Error?e.message:"Could not save visit pack.");}}
    finally{if(current(run))setBusy(false);}
  };
  return <Card><CardHeader><CardTitle className="flex gap-2 items-center"><FileText className="h-5 w-5"/>Prepare for my next visit</CardTitle>
    <CardDescription>Choose relevant original reports for {patient.name}. Make a private, printable index without AI interpretation.</CardDescription></CardHeader>
    <CardContent className="space-y-3">
      {!open?<Button onClick={()=>setOpen(true)}>Create visit pack</Button>:<>
        <p className="text-sm text-muted-foreground">Choose up to 8 reports. Uploaded dates are not report dates. Open originals in a new tab to check similar reports without losing this selection.</p>
        <label className="block text-sm font-medium">Patient name or initials<input className="mt-1 w-full rounded border p-2 bg-background" value={label} maxLength={100} disabled={busy||!!checked} onChange={e=>setLabel(e.target.value)}/></label>
        <label className="block text-sm font-medium">Visit date (optional)<input type="date" className="mt-1 w-full rounded border p-2 bg-background" value={date} disabled={busy||!!checked} onChange={e=>setDate(e.target.value)}/></label>
        <label className="block text-sm font-medium">My questions / reason for visit<textarea className="mt-1 w-full rounded border p-2 bg-background" maxLength={600} value={questions} disabled={busy||!!checked} onChange={e=>setQuestions(e.target.value)} rows={3}/></label>
        {!documents.length&&<p>No reports in this profile.</p>}
        <div className="max-h-72 overflow-auto space-y-2">{documents.filter(r=>r.patient_id===patient.id).map((r,index)=><div key={r.id} className="border rounded p-3 break-words">
          <label className="flex gap-3 items-start min-h-11 cursor-pointer"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={ids.includes(r.id)} disabled={busy||!!checked||(!ids.includes(r.id)&&ids.length>=MAX_VISIT_REPORTS)} onChange={e=>{setIds(old=>e.target.checked?[...old,r.id]:old.filter(id=>id!==r.id));setError("");}} aria-label={`Select ${r.filename} (item ${index+1}, uploaded ${uploadDate(r.uploaded_at)})`} aria-describedby={r.description?.trim()?`visit-note-${r.id}`:undefined}/>
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><strong className="block text-sm">{index+1}. {r.filename}</strong><span className="text-xs text-muted-foreground">Uploaded: {uploadDate(r.uploaded_at)}</span></span></label>
          {r.description?.trim()&&<p id={`visit-note-${r.id}`} className="text-sm text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]"><span className="font-medium">Saved description (not verified): </span>{r.description}</p>}
          <Link className="inline-flex items-center min-h-11 text-sm text-primary underline" aria-label={`Open original ${r.filename} (item ${index+1}, uploaded ${uploadDate(r.uploaded_at)}) in a new tab`} aria-describedby={r.description?.trim()?`visit-note-${r.id}`:undefined} to={`/document/${r.id}`} target="_blank" rel="noopener noreferrer">Open original report (new tab)</Link>
          {ids.includes(r.id)&&<label className="block text-sm font-medium">My label for the private index (optional, not verified)
            <input className="mt-1 w-full rounded border p-2 bg-background" aria-label={`My label for item ${index+1}: ${r.filename}`} maxLength={MAX_PRINT_LABEL} value={printLabels[r.id]??""} disabled={busy||!!checked} placeholder="e.g. report date or short label" onChange={e=>setPrintLabels(old=>({...old,[r.id]:e.target.value}))}/>
          </label>}
        </div>)}</div>
        <p className="text-xs text-muted-foreground">Saved descriptions are not copied into the private index. Only report labels you type above are included. Check the original before entering a report date.</p>
        <p className="text-sm" aria-live="polite">{ids.length} of {MAX_VISIT_REPORTS} selected</p>
        {!checked&&<Button onClick={prepare} disabled={busy||!ids.length}>Check originals and preview</Button>}
        {busy&&<p role="status" className="text-sm flex gap-2"><Loader2 className="h-4 w-4 animate-spin"/>Checking access and selected reports…</p>}
        {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
        {checked&&<div className="space-y-3">
          <p role="status" className="text-sm">{checked.filter(x=>x.status==="retrieved").length} of {checked.length} originals retrieved when checked. Unverified and unchecked originals are clearly marked.</p>
          <iframe ref={printable} title="Private visit pack preview" sandbox="allow-same-origin allow-modals" onLoad={()=>setPreviewLoaded(true)} srcDoc={makeVisitHtml(label,date,questions,checked,checkedAt)} className="w-full h-96 border rounded bg-white"/>
          <p className="text-xs text-muted-foreground">The saved or printed index is not encrypted. Keep it private. If your phone cannot print here, save the HTML copy and open it in a browser. No public sharing link is created.</p>
          <div className="flex flex-wrap gap-2"><Button disabled={busy||!previewLoaded} onClick={()=>save(true)}><Printer className="w-4 h-4 mr-2"/>Print / Save PDF</Button><Button variant="outline" disabled={busy} onClick={()=>save(false)}>Save private HTML copy</Button></div>
        </div>}
        <Button variant="outline" onClick={cancel}>{busy?"Cancel check":"Edit selection"}</Button>
        {message&&<p role="status" className="text-sm">{message}</p>}
      </>}
    </CardContent></Card>;
}
