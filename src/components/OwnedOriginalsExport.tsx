import { useEffect, useRef, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { downloadDocument } from "@/lib/storage";
import {
  MAX_REPORTS, MAX_TOTAL_BYTES, type ExportEntry, type Identity, type OriginalRow,
  makeOriginalsZip, prepareOriginals, unavailableReason, validateSelection, verifyPrepared
} from "@/lib/owned-originals-export";

const FIELDS = "id,patient_id,uploaded_by,filename,file_path,file_size,content_type,file_hash,uploaded_at";
const PAGE = 25;
const fileSize = (bytes: number) => bytes < 1024 ? bytes + " B" : bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + " KiB" : (bytes / (1024 * 1024)).toFixed(1) + " MiB";

async function ownIdentity(): Promise<Identity> {
  const { data: auth, error } = await supabase.auth.getUser();
  if (error || !auth.user) throw new Error("Sign in again to export your reports.");
  const { data: profiles, error: profileError } = await supabase.from("patients").select("id")
    .eq("created_by", auth.user.id).is("hospital_id", null).limit(2);
  if (profileError || profiles?.length !== 1)
    throw new Error("A single personal profile could not be verified. Export is unavailable.");
  return { userId: auth.user.id, patientId: profiles[0].id };
}
const scoped = (identity: Identity) => supabase.from("documents").select(FIELDS)
  .eq("patient_id", identity.patientId).eq("uploaded_by", identity.userId);

export default function OwnedOriginalsExport() {
  const [identity, setIdentity] = useState<Identity>();
  const [rows, setRows] = useState<OriginalRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [entries, setEntries] = useState<ExportEntry[]>();
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState("");
  const token = useRef(0);
  const activeIdentity = useRef<Identity>();
  const chosen = rows.filter(r => selected.has(r.id));
  const total = chosen.reduce((n, r) => n + (r.file_size ?? 0), 0);
  const included = entries?.filter(e => e.bytes).length ?? 0;
  const active = (run: number) => token.current === run;
  const invalidate = () => { token.current++; setBusy(false); setEntries(undefined); setSelected(new Set()); setProgress(""); setSaved(""); };
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || event === "USER_UPDATED" || event === "PASSWORD_RECOVERY" ||
          (activeIdentity.current && session?.user.id !== activeIdentity.current.userId)) {
        activeIdentity.current = undefined; invalidate(); setIdentity(undefined); setRows([]); setLoaded(false);
      }
    });
    return () => { token.current++; subscription.unsubscribe(); };
  }, []);
  const load = async (next: number) => {
    invalidate(); const run = ++token.current; setBusy(true); setError(""); setRows([]); setLoaded(false); setMore(false);
    try {
      const current = await ownIdentity();
      const { data, error: queryError } = await scoped(current).order("uploaded_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false }).range(next * PAGE, next * PAGE + PAGE);
      if (queryError) throw new Error("Could not list your reports. Please retry.");
      if (!active(run)) return;
      activeIdentity.current = current; setIdentity(current); setRows((data ?? []).slice(0, PAGE)); setMore((data?.length ?? 0) > PAGE); setPage(next); setLoaded(true);
    } catch (e) { if (active(run)) setError(e instanceof Error ? e.message : "Could not list reports."); }
    finally { if (active(run)) setBusy(false); }
  };
  const ioFor = (current: Identity, run: number) => ({
    checkIdentity: async () => {
      if (!active(run)) throw new Error("Export cancelled.");
      const now = await ownIdentity();
      if (now.userId !== current.userId || now.patientId !== current.patientId) throw new Error("Your account or profile changed. Start again.");
    },
    refresh: async (ids: string[]): Promise<OriginalRow[]> => {
      if (!ids.length) return [];
      const { data, error: queryError } = await scoped(current).in("id", ids);
      if (queryError) throw new Error("Could not verify report access.");
      return data ?? [];
    },
    download: downloadDocument,
    isCancelled: () => !active(run),
    progress: (done: number, count: number) => { if (active(run)) setProgress("Checking " + done + " of " + count + " reports…"); }
  });
  const prepare = async () => {
    if (!identity || busy) return;
    const run = ++token.current; setBusy(true); setEntries(undefined); setSaved(""); setError(""); setProgress("Verifying your profile…");
    try {
      validateSelection(chosen, identity);
      const result = await prepareOriginals(chosen, identity, ioFor(identity, run));
      if (active(run)) setEntries(result);
    } catch (e) { if (active(run)) setError(e instanceof Error ? e.message : "Could not prepare the export."); }
    finally { if (active(run)) { setBusy(false); setProgress(""); } }
  };
  const download = async () => {
    if (!identity || !entries || busy || !included) return;
    const run = ++token.current; setBusy(true); setError(""); setProgress("Checking access before download…");
    try {
      await verifyPrepared(entries, ioFor(identity, run));
      if (!active(run)) return;
      const zip = makeOriginalsZip(entries);
      if (!active(run)) return;
      const filename = "MediVault-originals-" + new Date().toISOString().slice(0, 10) + (included < entries.length ? "-partial" : "") + ".zip";
      const blob = new Blob([new Uint8Array(zip)], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      try {
        link.href = url; link.download = filename; document.body.appendChild(link); link.click();
      } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000); }
      setEntries(undefined); setSelected(new Set()); setSaved("Download requested: " + filename + ". Check your downloads and keep it private.");
    } catch (e) {
      if (active(run)) { setError(e instanceof Error ? e.message : "Could not download. Prepare again."); setEntries(undefined); }
    } finally { if (active(run)) { setBusy(false); setProgress(""); } }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Export my original uploads</CardTitle>
        <CardDescription>Take a ZIP of selected PDF, JPG and PNG files you uploaded to your own personal profile. Family and hospital records, AI summaries and other account data are not included. This is not a full account export.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">Up to 25 reports and 100 MiB per ZIP. Files are collected on this device. The ZIP is not encrypted; keep it private.</p>
        {!loaded && !busy && <Button onClick={() => load(0)}>List my uploads</Button>}
        {loaded && identity && <>
          {!rows.length && <p className="text-sm">No original uploads found on this page.</p>}
          <div className="space-y-2">
            {rows.map(row => {
              const reason = unavailableReason(row, identity);
              return <label key={row.id} className="flex gap-3 rounded-md border p-3 items-start">
                <input type="checkbox" checked={selected.has(row.id)} disabled={busy || !!entries || !!reason}
                  className="mt-1 h-4 w-4" onChange={e => {
                    const next = new Set(selected); if (e.target.checked) next.add(row.id); else next.delete(row.id);
                    setSelected(next); setError(""); setSaved("");
                  }} aria-label={"Select " + row.filename} />
                <span className="min-w-0 flex-1 break-words text-sm">
                  <span className="block font-medium">{row.filename}</span>
                  <span className="block text-muted-foreground">{reason ?? (fileSize(row.file_size ?? 0) + (row.uploaded_at ? " · " + row.uploaded_at.slice(0, 10) : ""))}</span>
                </span>
              </label>;
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="outline" size="sm" disabled={busy || !!entries || page === 0} onClick={() => load(page - 1)}>Previous</Button>
            <span className="text-sm">Page {page + 1}</span>
            <Button variant="outline" size="sm" disabled={busy || !!entries || !more} onClick={() => load(page + 1)}>Next</Button>
          </div>
          <p className="text-sm">{chosen.length} / {MAX_REPORTS} selected · {fileSize(total)} / 100 MiB</p>
          {total > MAX_TOTAL_BYTES && <p className="text-sm text-destructive">Select a smaller batch to continue.</p>}
          {!entries && <Button disabled={busy || !chosen.length || total > MAX_TOTAL_BYTES} onClick={prepare}>Prepare selected reports</Button>}
        </>}
        {busy && <div className="flex flex-wrap gap-2 items-center" role="status"><Loader2 className="h-4 w-4 animate-spin" />{progress || "Loading your uploads…"}<Button variant="outline" size="sm" onClick={invalidate}>Cancel</Button></div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {entries && <div className="space-y-3 rounded-md border p-3">
          <p className="font-medium" role="status">{included} of {entries.length} originals verified{included < entries.length ? " (partial export)" : ""}.</p>
          {entries.filter(e => !e.bytes).map(e => <p key={e.row.id} className="text-sm break-words">{e.row.filename}: {e.reason}</p>)}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !included} onClick={download}><Download className="h-4 w-4 mr-2" />Download {included < entries.length ? "partial " : ""}ZIP</Button>
            <Button disabled={busy} variant="outline" onClick={invalidate}>Discard export</Button>
          </div>
        </div>}
        {saved && <p role="status" className="text-sm break-words">{saved}</p>}
      </CardContent>
    </Card>
  );
}
