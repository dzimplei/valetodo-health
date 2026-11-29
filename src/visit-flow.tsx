import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { FileInput } from "@astryxdesign/core/FileInput";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Heading } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Plus } from "lucide-react";
import { date, day, insurerPaid, insuranceStatus, money, payoutExplanation, ReceiptImage, request, toCents, unreimbursed, type Attachment, type InboxData, type Visit } from "./inbox";
import { SalusNavigation } from "./salus-ui";
import { insurers, revenuePortal, treatments, type Insurer } from "./insurers";
import type { ReceiptReading } from "./claim-agent";
import type { ClaimApproval } from "./claim-approval";
import type { ClaimAgentAction, Provider } from "./provider-browser";
import { bindClaimDemo } from "../public/claim-demo.js";
import { watchPortal } from "../public/portal-stream.js";

const route = new URLSearchParams(location.search);
const visitId = route.get("visit") ?? "";
const receiptId = route.get("receipt");
const receiptTypes = "image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.heic,.heif";
const canRead = (mime:string) => /^image\/(?:jpeg|png|webp)$/.test(mime);
const receiptPath = (id:string, file?:string) => "/inbox?" + new URLSearchParams(file ? {visit:id,receipt:file} : {visit:id});
const problemText = (problem:unknown) => problem instanceof Error ? problem.message : "Could not save. Try again.";

type ClaimFields = {practitioner:string; date:string; amount?:number; treatment:string};
function claimFields(form:HTMLFormElement):ClaimFields {
  const values = new FormData(form);
  return {
    practitioner:String(values.get("provider") ?? "").trim(),
    date:String(values.get("date") ?? ""),
    amount:toCents(values.get("amount")),
    treatment:String(values.get("treatment") ?? ""),
  };
}

function ReceiptFields({draft, required = false}:{draft:Partial<ReceiptReading>; required?:boolean}) {
  const [provider, setProvider] = useState(draft.practitioner ?? "");
  return <>
    <TextInput label="Provider" htmlName="provider" value={provider} onChange={setProvider} size="lg"
      {...{required:true,maxLength:120}}/>
    <label>Date paid<input name="date" required type="date" max={day.format(new Date())} defaultValue={draft.date ?? ""}/></label>
    <label>Amount (€)<input name="amount" required type="number" min=".01" max="100000" step=".01" defaultValue={draft.amount == null ? "" : (draft.amount / 100).toFixed(2)}/></label>
    <label>Treatment<select name="treatment" required={required} defaultValue={draft.treatment ?? ""}>
      <option value="">Choose treatment</option>{treatments.map(name => <option key={name}>{name}</option>)}
    </select></label>
  </>;
}

async function attachReceipt(id:string, file:File) {
  const form = new FormData();
  form.set("visit", id);
  form.set("file", file);
  return request<{id:string}>("?action=attach", form);
}

function Intake({visit, data}:{visit?:Visit; data?:InboxData}) {
  const [file, setFile] = useState<File>();
  const [testFile, setTestFile] = useState<File>();
  const [draft, setDraft] = useState<Partial<ReceiptReading>>();
  const [pending, setPending] = useState<"reading" | "preparing" | "saving" | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{visit:string;receipt:string}>();
  const eventId = useRef("");
  const receiptPicker = useRef<HTMLInputElement>(null);
  const restorePickerFocus = useRef(false);
  const focusPicker = useCallback((button:HTMLButtonElement | null) => {
    if (button && restorePickerFocus.current) {
      restorePickerFocus.current = false;
      button.focus();
    }
  }, []);
  const focusReview = useCallback((heading:HTMLHeadingElement | null) => heading?.focus(), []);
  const insurer = visit?.insurer ?? data?.claims?.insurer;
  const ready = Boolean(data?.claims?.agent);
  const canSubmit = ready && insurer && insurer !== "other";

  async function pick(selected:File) {
    setFile(undefined);
    setDraft(undefined);
    setError("");
    eventId.current = "";
    if (selected.size === 0 || selected.size > 10 * 1024 * 1024) {
      setError("Choose a receipt under 10 MB.");
      return;
    }
    setFile(selected);
    if (ready && selected.name.toLowerCase()==="test-gp-receipt.png") {
      setTestFile(selected);
      return;
    }
    if (!ready || !canRead(selected.type)) {
      setDraft(visit ? undefined : {});
      return;
    }
    setPending("reading");
    let reading:Partial<ReceiptReading>={};
    try {
      const form = new FormData();
      form.set("file", selected);
      reading=await request<ReceiptReading>("?action=read-upload", form);
    } catch {
      setError("Codex couldn’t read this receipt. Enter the details to continue.");
    }
    if (reading.practitioner?.toLowerCase()==="oak clinic (sample)") {
      setTestFile(selected);
      setPending(null);
      return;
    }
    setDraft(reading);
    if (!reading.practitioner || !reading.date || reading.date>day.format(new Date()) || !reading.amount ||
        (canSubmit && !reading.treatment)) {
      setPending(null);
      return;
    }
    await persist(selected, {
      practitioner:reading.practitioner,date:reading.date,amount:reading.amount,treatment:reading.treatment ?? "",
    },Boolean(canSubmit),"preparing");
  }

  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || pending) return;
    const fields = claimFields(event.currentTarget);
    const submitClaim = !visit && canSubmit && (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "claim";
    if (submitClaim && !fields.treatment) {
      setError("Choose a treatment before submitting.");
      return;
    }
    await persist(file,fields,Boolean(submitClaim));
  }

  async function persist(selected:File,fields:ClaimFields,submitClaim:boolean,stage:"preparing"|"saving"="saving") {
    setPending(stage);
    setError("");
    let current = saved;
    try {
      if (!current) {
        eventId.current ||= crypto.randomUUID();
        const id = visit?.id ?? (await request<{id:string}>("?action=signal", {
          source:"manual", externalId:eventId.current, provider:fields.practitioner,
          occurredAt:fields.date + "T00:00:00.000Z", amount:fields.amount, confirmed:true,
        })).id;
        const attached = await attachReceipt(id, selected);
        current = {visit:id,receipt:attached.id};
        setSaved(current);
      }
      if (submitClaim) await request("?action=submit-claim", {id:current.visit,receipt:current.receipt,insurer,...fields,approved:true});
      const treatment = fields.treatment ? "&treatment=" + encodeURIComponent(fields.treatment) : "";
      location.assign(receiptPath(current.visit, current.receipt) + treatment +
        (!submitClaim && visit && ready && canRead(selected.type) ? "&read=1" : ""));
    } catch (problem) {
      setError(problemText(problem));
      setPending(null);
    }
  }

  if (testFile) return <SampleClaimBrowser receipt={testFile} onBack={()=>{
    setFile(undefined);
    setTestFile(undefined);
    restorePickerFocus.current = !visit;
  }}/>;

  if (!visit && !file) return <div className="receipt-add">
    <IconButton className="receipt-add-button" variant="primary" elevation="low"
      label="add recipe" icon={<Plus aria-hidden="true" strokeWidth={1.6}/>}
      ref={focusPicker} onClick={() => receiptPicker.current?.click()}/>
    <span className="receipt-add-label" aria-hidden="true">add recipe</span>
    <input ref={receiptPicker} type="file" accept={receiptTypes} hidden onChange={event => {
      const selected = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (selected) void pick(selected);
    }}/>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;

  if (pending==="reading" || pending==="preparing") return <Card className="receipt-panel receipt-agent-reading">
    <Heading level={1} className="receipt-flow-heading" ref={focusReview} tabIndex={-1}>Codex computer control</Heading>
    <p className="meta">{file?.name}</p>
    <Spinner size="xl" label={pending==="reading" ? "Codex is reading your receipt…" : "Opening your receipt in Salus…"}/>
  </Card>;

  return <Card className="receipt-panel">
    <Heading level={1} className="receipt-flow-heading" ref={visit ? undefined : focusReview} tabIndex={visit ? undefined : -1}>
      {draft ? "Correct receipt details" : "Add receipt"}
    </Heading>
    {visit && <p className="meta">{visit.provider} · {date.format(new Date(visit.occurred_at))}</p>}
    <form className="form" onSubmit={save}>
      <FileInput label="Receipt photo or PDF" accept={receiptTypes} value={file ?? null}
        isDisabled={Boolean(pending) || Boolean(saved) || !data} onChange={selected => {
          if (selected instanceof File) void pick(selected);
          else {
            restorePickerFocus.current = !visit;
            setFile(undefined);
            setDraft(undefined);
            setError("");
          }
        }}/>
      {error && <p className="error" role="alert">{error}</p>}
      {pending==="saving" && <p className="meta" role="status">Saving receipt…</p>}
      {draft && <ReceiptFields draft={draft}/>}
      {file && (visit || draft) && <footer className="receipt-actions">
        {canSubmit && !visit && <Button variant="primary" size="lg" type="submit" value="claim" isDisabled={Boolean(pending)} label="Save and prepare insurer claim"/>}
        <Button variant={canSubmit && !visit ? "secondary" : "primary"} size="lg" type="submit" value="save"
          isDisabled={Boolean(pending)} label={canSubmit && !visit ? "Save only" : "Save receipt"}/>
      </footer>}
    </form>
  </Card>;
}

function ClaimSection({title, status, children}:{title:string;status:string;children?:ReactNode}) {
  return <Card className="receipt-panel">
    <header className="receipt-section-heading"><Heading level={2}>{title}</Heading><p className="meta" role="status">{status}</p></header>
    {children}
  </Card>;
}

function ClaimApprovalControls({approval, recipient, reload}:{approval:ClaimApproval;recipient:string;reload:()=>Promise<void>}) {
  const [pending,setPending] = useState(false);
  const [error,setError] = useState("");
  const insurance = approval.kind === "insurer";
  async function decide(approve:boolean) {
    setPending(true);
    setError("");
    try {
      await request("?action=claim-approval",{id:approval.id,approve});
      await reload();
    } catch (problem) {
      setError(problemText(problem));
      setPending(false);
    }
  }
  return <section aria-label={insurance ? "Approve insurer claim" : "Approve Revenue receipt"}>
    <Heading level={3}>{insurance ? "Submit this claim?" : "Save this receipt to Revenue?"}</Heading>
    <p>{recipient} · {money(approval.amount)} · {approval.date}</p>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="receipt-actions">
      <Button variant="primary" size="lg" label={insurance ? "Approve and submit" : "Approve and save to Revenue"} isDisabled={pending} onClick={()=>void decide(true)}/>
      <Button size="lg" label="Stop here" isDisabled={pending} onClick={()=>void decide(false)}/>
    </div>
  </section>;
}

function InsurerOutcome({visit, insurer, waiting, reload}:{visit:Visit;insurer:Insurer | null;waiting:boolean;reload:()=>Promise<void>}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [resolution, setResolution] = useState("submitted");
  const uncertain = visit.status === "submission_unknown";
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    const values = new FormData(event.currentTarget);
    const reason = String(values.get("reason") ?? "").trim();
    try {
      const fields = uncertain || (!waiting && resolution === "submitted")
        ? {status:resolution,insurer,reference:resolution === "submitted" ? values.get("reference") : undefined,
            reason:resolution === "receipt_received" ? values.get("reason") : undefined}
        : {status:waiting ? "settled" : "no_reimbursement",amount:visit.amount ?? toCents(values.get("amount")),
            reimbursed:waiting ? toCents(values.get("reimbursed")) : 0,reason:reason || (waiting ? undefined : "No insurer reimbursement received.")};
      await request("?action=update", {id:visit.id,...fields,insurer:insurer ?? undefined});
      await reload();
    } catch (problem) { setError(problemText(problem)); }
    finally { setPending(false); }
  }
  return <details className="receipt-options">
    <summary>{waiting ? "Record insurer payout" : "Record insurer outcome"}</summary>
    <form className="form" onSubmit={save}>
      {!waiting && <label>Outcome<select value={resolution} onChange={event => setResolution(event.target.value)}>
        <option value="submitted">Claim submitted</option>
        {uncertain ? <option value="receipt_received">Confirmed it was never submitted</option> :
          <option value="no_reimbursement">No reimbursement</option>}
      </select></label>}
      {!waiting && resolution === "submitted" && <label>Claim reference<input name="reference" required maxLength={120}/></label>}
      {!waiting && resolution === "receipt_received" && <label>What did you verify?<input name="reason" required maxLength={240}/></label>}
      {(waiting || resolution === "no_reimbursement") && visit.amount === null && <label>Amount paid (€)<input name="amount" required type="number" min="0" max="100000" step=".01"/></label>}
      {waiting && <label>Final payout (€)<input name="reimbursed" required type="number" min="0" max={visit.amount === null ? 100000 : visit.amount / 100} step=".01"/></label>}
      {(waiting || resolution === "no_reimbursement") && <label>Reason given by the insurer (optional)<input name="reason" maxLength={240}/></label>}
      {error && <p className="error" role="alert">{error}</p>}
      <Button variant="primary" size="lg" type="submit" isDisabled={pending} label="Save outcome"/>
    </form>
  </details>;
}

function PayoutReason({visit,reason,reload}:{visit:Visit;reason:string|null;reload:()=>Promise<void>}) {
  const [status,setStatus] = useState("");
  const [saving,setSaving] = useState(false);
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const note = new FormData(event.currentTarget).get("reason");
    setStatus("");
    setSaving(true);
    try {
      await request("?action=payout-reason",{id:visit.id,reason:note});
      await reload();
      setStatus("Reason saved.");
    } catch (error) { setStatus(problemText(error)); }
    finally { setSaving(false); }
  }
  return <details className="receipt-options">
    <summary>{reason ? "Edit insurer’s reason" : "Add insurer’s reason"}</summary>
    <form className="form" onSubmit={save}>
      <label>Reason given by the insurer<input name="reason" defaultValue={reason ?? ""} maxLength={240}/></label>
      <Button variant="primary" size="lg" type="submit" label="Save reason" isDisabled={saving}/>
      <p className="meta" role="status">{status}</p>
    </form>
  </details>;
}

function Insurance({visit, file, data, reload}:{visit:Visit;file:Attachment;data:InboxData;reload:()=>Promise<void>}) {
  const [draft, setDraft] = useState<ReceiptReading>();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const hasRead = useRef(false);
  const insurer = visit.insurer ?? data.claims?.insurer ?? null;
  const state = data.claims?.runs.find(run => run.visit_id === visit.id)?.state;
  const approval = data.approvals?.find(item => item.kind === "insurer");
  const cached = data.copilot?.read;
  const running = state === "running" || state === "submitting";
  const waiting = visit.status === "submitted" || visit.status === "reimbursement_pending";
  const uncertain = visit.status === "submission_unknown";
  const final = unreimbursed(visit);
  const paid = insurerPaid(visit);
  const payout = payoutExplanation(visit);
  const portal = insurer && insurer !== "other" && data.claims?.browser
    ? `/inbox/private-browser?provider=${insurer}&open=1&visit=${visit.id}&receipt=${file.id}${state==="sign_in"?"&signin=1":""}`
    : insurer ? insurers[insurer].claims : undefined;

  useEffect(() => {
    if (cached?.receiptId === file.id) {
      try { setDraft(JSON.parse(cached.reply) as ReceiptReading); } catch {}
      return;
    }
    if (hasRead.current || route.get("read") !== "1" || !data.claims?.agent || !canRead(file.mime) || visit.status !== "receipt_received" || running) return;
    hasRead.current = true;
    void (async () => {
      setPending("Salus is reading your receipt…");
      try { setDraft(await request<ReceiptReading>("?action=read-receipt", {id:visit.id,receipt:file.id})); }
      catch { setError("Couldn’t read this receipt. Check the details below."); }
      finally { setPending(""); }
    })();
  }, [cached, data.claims?.agent, file.id, file.mime, running, visit.id, visit.status]);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending("Starting claim…");
    setError("");
    try {
      await request("?action=submit-claim", {id:visit.id,receipt:file.id,insurer,...claimFields(event.currentTarget),approved:true});
      await reload();
    } catch (problem) { setError(problemText(problem)); }
    finally { setPending(""); }
  }

  const needsPortal = uncertain || state === "sign_in" || state === "review";
  return <ClaimSection title="Insurance" status={approval ? "Waiting for your approval" : insuranceStatus(visit, state)}>
    {approval && <ClaimApprovalControls key={approval.id} approval={approval} recipient={approval.provider ? insurers[approval.provider].name : "Insurer"} reload={reload}/>}
    {visit.reference && <p className="meta">Reference {visit.reference}</p>}
    {visit.status === "submitted" && visit.amount !== null && <p className="meta">Claim sent for {money(visit.amount)}. The insurer will confirm what it covers.</p>}
    {paid !== null && <p>Insurer paid {money(paid)}{visit.status === "reimbursement_pending" ? " so far" : ""}</p>}
    {payout?.breakdown && <p className="meta">{payout.breakdown}</p>}
    {payout?.reason && <p className="meta">Insurer’s reason: {payout.reason}</p>}
    {payout && !waiting && <PayoutReason key={visit.id} visit={visit} reason={payout.reason} reload={reload}/>}
    {waiting && !running && <InsurerOutcome visit={visit} insurer={insurer} waiting reload={reload}/>}
    {final === null && !waiting && !running && <>
      {needsPortal && portal && <Button size="lg" href={portal} label={state === "sign_in" ? "Sign in to insurer" : "Open insurer"}/>}
      {!uncertain && visit.status === "receipt_received" && (data.claims?.agent && insurer && insurer !== "other"
        ? <form key={draft ? "read" : "saved"} className="form" onSubmit={submit}>
            <ReceiptFields draft={{
              practitioner:draft?.practitioner ?? visit.provider,
              date:draft?.date ?? day.format(new Date(visit.occurred_at)),
              amount:draft?.amount ?? visit.amount,
              treatment:draft?.treatment ?? treatments.find(name => name === route.get("treatment")),
            }} required/>
            {error && <p className="error" role="alert">{error}</p>}
            <Button variant="primary" size="lg" type="submit" isDisabled={Boolean(pending)} label={pending || "Prepare insurer claim"}/>
          </form>
        : data.claims?.agent ? <Button size="lg" href="/inbox/connections?step=insurer" label="Connect insurer"/>
          : <p className="meta">Salus can’t prepare this claim right now.</p>)}
      {(uncertain || visit.status === "receipt_received") && <InsurerOutcome visit={visit} insurer={insurer} waiting={false} reload={reload}/>}
    </>}
  </ClaimSection>;
}

function Tax({visit, file, data, reload}:{visit:Visit;file:Attachment;data:InboxData;reload:()=>Promise<void>}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("general");
  const [eligibleInput, setEligibleInput] = useState<string>();
  const balance = unreimbursed(visit);
  const state = data.revenue?.state;
  const approval = data.approvals?.find(item => item.kind === "revenue");
  const running = state === "running" || state === "saving";
  const portal = data.claims?.browser ? `/inbox/private-browser?provider=revenue&open=1&taxVisit=${visit.id}${state==="sign_in"?"&signin=1":""}` : revenuePortal;
  const automated = Boolean(data.claims?.agent && data.claims?.browser);
  const eligibleValue = eligibleInput ?? ((visit.tax_eligible ?? balance ?? 0) / 100).toFixed(2);
  const willSend = automated && category === "general" && toCents(eligibleValue) === balance;
  const status = balance === null ? "Awaiting insurer outcome" : balance === 0 ? "No remaining expense" :
    approval ? "Waiting for your approval" : state === "running" ? "Preparing receipt" : state === "saving" ? "Sending receipt" : state === "saved" ? "Receipt added to Revenue" :
    state === "unknown" ? "Check Revenue" : "Ready for review";

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!balance) return;
    const values = new FormData(event.currentTarget);
    const paidDate = String(values.get("date"));
    const year = Number(paidDate.slice(0, 4));
    const eligible = toCents(values.get("eligible"));
    setPending(true);
    setError("");
    try {
      if (willSend) {
        await request("?action=record-revenue", {id:visit.id,receipt:file.id,date:paidDate,year,eligible,category,approved:true});
        await reload();
      } else {
        await request("?action=tax", {id:visit.id,year,eligible});
        location.assign(portal);
      }
    } catch (problem) { setError(problemText(problem)); }
    finally { setPending(false); }
  }

  if (data.sampleRevenue) {
    const reference = data.sampleRevenue.reference;
    return <ClaimSection title="Tax" status={reference ? "Sample claim submitted" : "Sample Revenue"}>
      {balance !== null && balance > 0 && <p>Unreimbursed {money(balance)}</p>}
      <p className="meta">Revenue is disconnected. This simulation uses a built-in receipt.</p>
      {reference ? <p>Revenue test reference <strong>{reference}</strong></p> : <SampleClaimBrowser taxVisit={visit.id}/>}
      <a href={portal}>Connect Revenue</a>
    </ClaimSection>;
  }

  return <ClaimSection title="Tax" status={status}>
    {balance !== null && balance > 0 && <p>Unreimbursed {money(balance)}</p>}
    {approval && <ClaimApprovalControls key={approval.id} approval={approval} recipient="Revenue Receipts Tracker" reload={reload}/>}
    {(state === "saved" || state === "unknown") && <Button variant="primary" size="lg" href={portal}
      label={state === "saved" ? "Review and sign in myAccount" : "Check Receipts Tracker"}/>}
    {balance !== null && balance > 0 && !running && state !== "saved" && state !== "unknown" && <form className="form" onSubmit={submit}>
      {automated && <label>Category<select value={category} onChange={event => setCategory(event.target.value)}>
        <option value="general">General health expense</option><option value="special">Other health expense</option>
      </select></label>}
      <label>Date paid<input name="date" type="date" required max={day.format(new Date())} defaultValue={day.format(new Date(visit.occurred_at))}/></label>
      <label>Qualifying expense (€)<input name="eligible" type="number" min=".01" max={(balance / 100).toFixed(2)} step=".01" value={eligibleValue} onChange={event => setEligibleInput(event.target.value)} required/></label>
      {state === "sign_in" && <a href={portal}>Sign in to Revenue</a>}
      {(state === "review" || state === "unavailable") && <a href={portal}>Open Revenue to check the receipt</a>}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="meta">Continue only if this expense qualifies and you haven’t already claimed it.</p>
      <Button variant="primary" size="lg" type="submit" isDisabled={pending}
        label={pending ? "Saving…" : willSend ? "Prepare Revenue receipt" : "Continue in Revenue"}/>
    </form>}
  </ClaimSection>;
}

const agentActionLabels:Record<ClaimAgentAction,string>={
  inspect:"Checked the provider’s form",
  fill:"Entered receipt details",
  upload:"Attached the receipt",
};

function ClaimBrowserPreview({provider,portal,visit}:{provider:Provider;portal:string;visit:string}) {
  const [preview,setPreview]=useState<{url:string;mode:"live"|"snapshot";point:number[]|null}>();
  const [message,setMessage]=useState("Waiting for the provider browser…");
  useEffect(()=>{
    let frameUrl:string|undefined;
    const releaseFrame=()=>{
      if (frameUrl) URL.revokeObjectURL(frameUrl);
      frameUrl=undefined;
    };
    const clearPreview=(status:string)=>{
      releaseFrame();
      setPreview(undefined);
      setMessage(status);
    };
    const stop=watchPortal(provider,{
      activityVisit:visit,waitForOpen:true,
      onFrame(image:Blob,{mode,cursor}:{mode:"live"|"snapshot";cursor:string}) {
        const point=/^\d{1,3}(?:\.\d+)?,\d{1,3}(?:\.\d+)?$/.test(cursor) ? cursor.split(",").map(Number) : null;
        releaseFrame();
        frameUrl=URL.createObjectURL(image);
        setPreview({url:frameUrl,mode,point:point?.every(value=>value<=100) ? point : null});
      },
      onClosed:()=>clearPreview("The provider browser preview has ended."),
      onUnavailable:()=>clearPreview("Reconnecting to the provider browser…"),
    });
    return ()=>{stop();releaseFrame();};
  },[provider,visit]);
  const caption=preview?.mode==="live" ? "Live browser preview" : "Browser snapshot";
  return <figure className="receipt-agent-preview">
    <figcaption className="meta" role="status">{preview ? `${caption} · ${portal}` : message}</figcaption>
    {preview && <div className="claim-demo-screen">
      <img className="receipt-demo-confirmation" src={preview.url} alt={`${caption} of ${portal}`}/>
      {preview.point && <span className="claim-demo-cursor" aria-hidden="true"
        style={{left:preview.point[0]+"%",top:preview.point[1]+"%"}}/>}
    </div>}
  </figure>;
}

function ClaimAgentActivity({provider,visit,actions,waiting,sending}:{provider:Provider;visit:string;actions:ClaimAgentAction[];waiting:boolean;sending:boolean}) {
  const portal=provider==="revenue" ? "Revenue" : insurers[provider].name;
  const status=waiting ? "Waiting for your approval" : sending ? `Sending to ${portal}…` : `Preparing your receipt for ${portal}…`;
  return <Card className="receipt-panel" aria-label="Codex computer control">
    <Heading level={2}>Codex computer control</Heading>
    <p className="meta" role="status">{status}</p>
    {actions.length>0 && <ul className="receipt-agent-steps">
      {actions.map(action=><li key={action}>{agentActionLabels[action]}</li>)}
    </ul>}
    <ClaimBrowserPreview key={provider+":"+visit} provider={provider} portal={portal} visit={visit}/>
  </Card>;
}

function SampleClaimBrowser({portal,receipt,onBack,taxVisit}:{portal?:string;receipt?:File;onBack?:()=>void;taxVisit?:string}) {
  const panel=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if (!panel.current) return;
    const cleanup=bindClaimDemo(panel.current,{receipt,taxOnly:Boolean(taxVisit)});
    if (receipt || taxVisit) panel.current.querySelector("form")?.requestSubmit();
    return cleanup;
  },[receipt,taxVisit]);
  const content = <>
    <Heading level={receipt ? 1 : taxVisit ? 3 : 2}>Codex computer control</Heading>
    {portal && <p className="meta">Your claim is paused until you sign in to {portal}. You can watch Codex run a test here without signing in to the provider.</p>}
    {receipt && <p className="meta">{receipt.name} · Test insurer and Revenue portals</p>}
    <div className="receipt-agent-preview" ref={panel}>
      <form id="sample-claim" className="form" method="post"
        action={taxVisit ? "/inbox/claim-demo?taxVisit="+encodeURIComponent(taxVisit) : "/inbox/claim-demo"}>
        {!receipt && !taxVisit && <p className="meta">The test uses a built-in receipt and sample portals.</p>}
        <Button variant={receipt || taxVisit ? "secondary" : "primary"} size="lg" type="submit"
          label={taxVisit ? "Run Revenue sample again" : receipt ? "Run test again" : "Watch Codex run a test claim"}/>
        {onBack && <Button size="lg" type="button" label="Choose another receipt" onClick={onBack}/>}
      </form>
      <p id="sample-status" className="meta" role="status"/>
      <figure id="sample-browser" className="receipt-agent-preview" hidden>
        <figcaption id="sample-browser-title">Browser</figcaption>
        <div className="claim-demo-screen">
          <img id="sample-confirmation" className="receipt-demo-confirmation" alt="" hidden/>
          <span id="sample-cursor" className="claim-demo-cursor" aria-hidden="true" hidden/>
        </div>
      </figure>
      <section id="sample-approval" aria-labelledby="sample-approval-title" hidden>
        <Heading id="sample-approval-title" level={3}/>
        <p id="sample-approval-details"/>
        <div className="receipt-actions">
          <Button id="sample-approve" variant="primary" size="lg" type="button" label="Approve test submission"/>
          <Button id="sample-decline" size="lg" type="button" label="Stop test"/>
        </div>
      </section>
      <dl id="sample-outcome" className="facts" hidden>
        {!taxVisit && <>
          <div><dt>Sample claim reference</dt><dd id="sample-reference"/></div>
          <div><dt>Receipt amount</dt><dd id="sample-paid"/></div>
          <div><dt>Sample insurer settlement</dt><dd id="sample-settlement"/></div>
          <div><dt>Why this amount</dt><dd id="sample-coverage"/></div>
          <div><dt>Expense for Revenue review</dt><dd id="sample-unreimbursed"/></div>
        </>}
        <div id="sample-revenue-outcome" hidden><dt>Revenue test reference</dt><dd id="sample-revenue-reference"/></div>
      </dl>
    </div>
  </>;
  return taxVisit ? content : <Card className="receipt-panel" aria-label="Codex computer control">{content}</Card>;
}

function ReceiptActivity({activity}:{activity:NonNullable<InboxData["activity"]>}) {
  if (!activity.length) return null;
  return <Card className="receipt-panel">
    <Heading level={2}>Salus activity</Heading>
    {activity.map(item=>{
      const title=item.kind==="insurer_submitted" ? "Insurer claim submitted" : "Receipt added to Revenue";
      const screenshot="/inbox/api?agentScreenshot="+item.id;
      return <div key={item.id} className="receipt-activity-item">
        <p><strong>{title}</strong>{item.reference && <small className="meta"> · {item.reference}</small>}</p>
        {item.screenshot && <a href={screenshot} target="_blank" rel="noopener">
          <img className="receipt-demo-confirmation" src={screenshot} alt={title+" confirmation"} loading="lazy"/>
        </a>}
      </div>;
    })}
  </Card>;
}

export default function VisitFlow({upload}:{upload:boolean}) {
  const [data, setData] = useState<InboxData>();
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    try {
      setData(await request<InboxData>(visitId ? "?visit=" + encodeURIComponent(visitId) : ""));
      setError("");
    } catch (problem) { setError(problemText(problem)); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  const visit = data?.visits.find(item => item.id === visitId && item.status !== "dismissed");
  const files = data?.files.filter(item => item.visit_id === visit?.id) ?? [];
  const file = files.find(item => item.id === receiptId) ?? files[0];
  const insurerRun = data?.claims?.runs.find(run => run.visit_id === visitId);
  const activeClaim = insurerRun?.state==="running" || insurerRun?.state==="submitting" ? insurerRun : null;
  const activeProvider = activeClaim?.insurer ?? (data?.revenue?.state === "running" || data?.revenue?.state === "saving" ? "revenue" : null);
  const signInPortal = insurerRun?.state==="sign_in" && visit &&
    (visit.status==="receipt_received" || visit.status==="submission_unknown") ? insurers[insurerRun.insurer].name : null;
  const waitingForApproval=data?.approvals?.some(approval=>approval.kind===(activeProvider==="revenue" ? "revenue" : "insurer")) ?? false;
  useEffect(() => {
    if (!activeProvider) return;
    const timer = window.setInterval(() => void reload(), 1500);
    return () => window.clearInterval(timer);
  }, [activeProvider, reload]);

  return <main className="app receipt-app receipt-workspace">
    <SalusNavigation active="receipts"/>
    {error && <p className="error" role="alert">{error}</p>}
    {!data && !error && <p className="meta" role="status">Loading…</p>}
    {data && visitId && !visit && <p>Receipt unavailable.</p>}
    {data && (visitId ? visit && (upload || !file) : true) && <Intake visit={visit} data={data}/>}
    {data && visit && file && !upload && <>
      <Card className="receipt-panel">
        <Heading level={1}>{visit.provider}</Heading>
        <p className="meta">{date.format(new Date(visit.occurred_at))}{visit.amount !== null && " · " + money(visit.amount)}</p>
      </Card>
      {activeProvider && <ClaimAgentActivity provider={activeProvider} visit={visit.id} actions={data.agentActions ?? []}
        waiting={waitingForApproval} sending={activeClaim?.state==="submitting" || data.revenue?.state==="saving"}/>}
      {!activeProvider && signInPortal && data.claims?.agent && <SampleClaimBrowser key={signInPortal} portal={signInPortal}/>}
      <Insurance key={"insurance:"+file.id} visit={visit} file={file} data={data} reload={reload}/>
      <Tax key={"tax:"+file.id} visit={visit} file={file} data={data} reload={reload}/>
      <Card className="receipt-panel receipt-originals" aria-label="Uploaded receipts">
        <Heading level={2}>{files.length > 1 ? "Receipts" : "Receipt"}</Heading>
        {files.map(item => <figure key={item.id}>
          <ReceiptImage file={item}/>
          <figcaption><a href={`/inbox/api?attachment=${item.id}`}>{files.length > 1 ? `Download ${item.name}` : "Download receipt"}</a></figcaption>
        </figure>)}
      </Card>
      <ReceiptActivity activity={data.activity ?? []}/>
    </>}
  </main>;
}
