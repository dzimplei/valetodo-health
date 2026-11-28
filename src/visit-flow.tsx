import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { claimMessages, date, money, request, toCents, unreimbursed, type Attachment, type InboxData, type Visit } from "./inbox";
import { insurers, revenueIcon, revenuePortal, treatments, type Insurer } from "./insurers";
import { watchPortal } from "../public/portal-stream.js";
import { SalusBrand } from "./salus-ui";
import { AgentActivity } from "./activity-feed";
import type { ReceiptReading } from "./claim-agent";

type Page = "receipt" | "claim" | "tax-claim";
const route=new URLSearchParams(location.search);
const visitId=route.get("visit") ?? "";
const receiptId=route.get("receipt");
const retrySignIn=route.get("resume")==="1";
const visitPath=(page:string)=>`/inbox/${page}?visit=${encodeURIComponent(visitId)}`;
const inbox=`/inbox?visit=${encodeURIComponent(visitId)}`;
const yearFormat=new Intl.DateTimeFormat("en-IE",{year:"numeric",timeZone:"Europe/Dublin"});
const dayFormat=new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Europe/Dublin"});
const receiptTypes="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.heic,.heif";
const previewType=/^image\/(?:jpeg|png|webp)$/;

async function saveReceipt(id:string,file:File) {
  const form=new FormData();
  form.set("visit",id);
  form.set("file",file);
  return request<{id:string}>("?action=attach",form);
}

function Symbol({name}:{name:"receipt"|"camera"|"check"|"agent"}) {
  const paths={
    receipt:"M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6",
    camera:"M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0z",
    check:"M20 6 9 17l-5-5",
    agent:"M5 7h14v10H5z M8 12h.01 M16 12h.01 M12 4v3 M3 10v4 M21 10v4",
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}

function VisitSummary({visit}:{visit:Visit}) {
  return <div className="flow-visit"><span className="flow-icon"><Symbol name="receipt"/></span><div><strong>{visit.provider}</strong><span>{date.format(new Date(visit.occurred_at))}</span></div>
    {visit.amount!==null && <strong className="flow-amount">{money(visit.amount)}</strong>}</div>;
}

function ReceiptPreview({file,saved}:{file?:File;saved?:Attachment}) {
  const [url,setURL]=useState("");
  useEffect(()=>{
    let source="";
    const abort=new AbortController();
    setURL("");
    if (file && previewType.test(file.type)) {
      source=URL.createObjectURL(file);
      setURL(source);
    } else if (saved?.mime && previewType.test(saved.mime)) {
      void fetch(`/inbox/api?attachment=${saved.id}`,{signal:abort.signal}).then(async response=>{
        const blob=await response.blob();
        if (response.ok && previewType.test(blob.type) && !abort.signal.aborted) {
          source=URL.createObjectURL(blob);
          setURL(source);
        }
      }).catch(()=>{});
    }
    return ()=>{abort.abort();if(source)URL.revokeObjectURL(source);};
  },[file,saved?.id,saved?.mime]);
  const name=file?.name ?? saved?.name;
  return <div className="flow-preview">{url ? <img src={url} alt="Receipt preview"/> :
    <div className="flow-preview-file"><Symbol name="receipt"/><strong>{name}</strong></div>}</div>;
}

function ReceiptScreen({visit}:{visit:Visit}) {
  const [file,setFile]=useState<File>();
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  function choose(selected?:File) {
    if (!selected) return;
    if (selected.size===0 || selected.size>10*1024*1024) {
      setError("Choose a photo or PDF under 10 MB.");
      return;
    }
    setError("");
    setFile(selected);
  }
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || pending) return;
    setPending(true);
    setError("");
    try {
      const result=await saveReceipt(visit.id,file);
      const button=(event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;
      location.assign(visitPath("claim")+"&receipt="+encodeURIComponent(result.id)+(button?.value==="read"?"&read=1":""));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the receipt.");
      setPending(false);
    }
  }
  return <section className="detail flow-card flow-receipt"><h1>{file?"Review receipt":"Add a receipt"}</h1>
    <p className="meta">{file?"Check that the clinic, date and total are visible.":"Take a clear photo or choose an image."}</p>
    <VisitSummary visit={visit}/>
    {error && <p className="error" role="alert">{error}</p>}
    {file ? <form onSubmit={save}><ReceiptPreview file={file}/>{previewType.test(file.type) && <><p className="meta">Reading shares this screenshot with GitHub Copilot.</p><button className="primary flow-button" value="read" disabled={pending}>Save and read with Copilot</button></>}<button className={`${previewType.test(file.type)?"secondary":"primary"} flow-button`} disabled={pending}><Symbol name="check"/>{pending?"Saving receipt…":"Save receipt"}</button></form>
      : <div className="flow-receipt-actions">
        <label className="flow-drop" htmlFor="flow-file"><Symbol name="receipt"/><strong>Add receipt image</strong><span>Photo or PDF · up to 10 MB</span></label>
        <input className="flow-file" id="flow-camera" type="file" accept="image/*" capture="environment" aria-label="Take a receipt photo" onChange={event=>choose(event.target.files?.[0])}/>
        <label className="primary flow-button" htmlFor="flow-camera"><Symbol name="camera"/>Take a photo</label>
        <input className="flow-file" id="flow-file" type="file" accept={receiptTypes} aria-label="Choose receipt image" onChange={event=>choose(event.target.files?.[0])}/>
        <label className="secondary flow-button" htmlFor="flow-file">Choose image</label>
      </div>}
  </section>;
}

function StandaloneReceipt() {
  const [file,setFile]=useState<File>();
  const [draft,setDraft]=useState<ReceiptReading>();
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [insurer,setInsurer]=useState<Exclude<Insurer,"other">>();
  const [approved,setApproved]=useState(false);
  const eventId=useRef("");
  const savedReceipt=useRef<{visit:string;id:string}|undefined>(undefined);
  useEffect(()=>{void request<InboxData>().then(data=>{
    const provider=data.claims?.insurer;
    if (data.claims?.agent && provider && provider!=="other") setInsurer(provider);
  }).catch(()=>{});},[]);
  async function read() {
    if (!file || pending) return;
    setPending(true);setError("");
    try {
      const form=new FormData();form.set("file",file);
      setDraft(await request<ReceiptReading>("?action=read-upload",form));
    } catch (problem) {
      setDraft({practitioner:null,date:null,amount:null,treatment:null});
      setError(problem instanceof Error?problem.message:"Could not read the receipt.");
    } finally {setPending(false);}
  }
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || pending) return;
    const form=new FormData(event.currentTarget);
    if (approved && !form.get("treatment")) {setError("Choose a treatment before submitting the claim.");return;}
    setPending(true);setError("");
    try {
      eventId.current ||= crypto.randomUUID();
      const visit=await request<{id:string}>("?action=signal",{source:"manual",externalId:eventId.current,
        provider:form.get("provider"),occurredAt:`${form.get("date")}T12:00:00.000Z`,amount:toCents(form.get("amount")),confirmed:true});
      if (!savedReceipt.current) savedReceipt.current={visit:visit.id,id:(await saveReceipt(visit.id,file)).id};
      const saved=savedReceipt.current;
      if (approved && insurer) await request("?action=submit-claim",{id:saved.visit,receipt:saved.id,approved:true,insurer,
        practitioner:form.get("provider"),date:form.get("date"),amount:toCents(form.get("amount")),treatment:form.get("treatment")});
      location.assign("/inbox/claim?"+new URLSearchParams({visit:saved.visit,receipt:saved.id,treatment:String(form.get("treatment")??"")}));
    } catch (problem) {setError(problem instanceof Error?problem.message:"Could not save the receipt.");setPending(false);}
  }
  return <main className="app salus-shell salus-narrow app-flow"><header className="topbar"><SalusBrand/><a href="/inbox">Inbox</a></header>
    <section className="detail flow-card flow-receipt"><h1>Add a receipt</h1>
    <label className="form">Receipt screenshot<input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" disabled={pending} onChange={event=>{
      const chosen=event.target.files?.[0];setDraft(undefined);setApproved(false);setError("");eventId.current="";savedReceipt.current=undefined;
      if (chosen && (chosen.size===0 || chosen.size>10*1024*1024)) {setError("Choose a non-empty file under 10 MB.");setFile(undefined);} else setFile(chosen);
    }}/></label>
    {file && <ReceiptPreview file={file}/>}{error && <p role="alert" className="error">{error}</p>}
    {file && !draft && <div className="form">{previewType.test(file.type) && <><p className="meta">Read with Copilot shares the screenshot with GitHub Copilot.</p><button className="primary" type="button" disabled={pending} onClick={()=>void read()}>{pending?"Reading receipt…":"Read with Copilot"}</button></>}
      <button className="secondary" type="button" disabled={pending} onClick={()=>setDraft({practitioner:null,date:null,amount:null,treatment:null})}>Enter details</button></div>}
    {file && draft && <form className="form" onSubmit={save}>
      <label>Clinic or provider<input name="provider" required maxLength={120} defaultValue={draft.practitioner??""}/></label>
      <label>Date paid<input name="date" type="date" required max={dayFormat.format(new Date())} defaultValue={draft.date??""}/></label>
      <label>Amount paid (€)<input name="amount" type="number" required min=".01" max="100000" step=".01" defaultValue={draft.amount==null?"":(draft.amount/100).toFixed(2)}/></label>
      <label>Treatment<select name="treatment" defaultValue={draft.treatment??""}><option value="">Choose treatment</option>{treatments.map(name=><option key={name}>{name}</option>)}</select></label>
      {insurer && <label className="consent"><input type="checkbox" checked={approved} onChange={event=>setApproved(event.target.checked)}/> I authorise GitHub Copilot to use this receipt and Valetodo to submit this claim to {insurers[insurer].name}.</label>}
      <button className="primary" disabled={pending}>{pending?"Saving receipt…":approved?"Submit insurance claim":"Review insurance claim"}</button>
    </form>}</section></main>;
}

function PortalView({provider}:{provider:string}) {
  const imageRef=useRef<HTMLImageElement>(null);
  const [ready,setReady]=useState(false);
  const [cursor,setCursor]=useState("");
  useEffect(()=>{
    let current="";
    const stop=watchPortal(provider,{
      waitForOpen:true,
      onFrame(blob,meta) {
        const old=current;
        current=URL.createObjectURL(blob);
        if (imageRef.current) {
          imageRef.current.src=current;
          imageRef.current.dataset.delivery=meta.mode;
        }
        setReady(true);
        setCursor(meta.cursor);
        if (old) URL.revokeObjectURL(old);
      },
    });
    return ()=>{stop();if(current)URL.revokeObjectURL(current);};
  },[provider]);
  const [x,y]=cursor.split(",").map(Number);
  return <div className="flow-portal-preview" aria-label="Claim browser">
    <img ref={imageRef} hidden={!ready} alt="Current insurer screen"/>
    {ready && Number.isFinite(x) && Number.isFinite(y) && x>=0 && y>=0 && x<=100 && y<=100 &&
      <svg className="flow-pointer" aria-hidden="true" viewBox="0 0 33 41" style={{left:`${x}%`,top:`${y}%`}}><path d="m3 2 27 22-13 2 6 11-5 2-7-13-7 8z" fill="#0d5c49" stroke="white" strokeWidth="2" strokeLinejoin="round"/></svg>}
    {!ready && <p className="meta">Opening the private browser…</p>}
  </div>;
}

function AgentPanel({state,insurer}:{state?:string;insurer:Insurer|null}) {
  return <aside className="detail flow-card flow-agent-panel"><span className="flow-icon"><Symbol name="agent"/></span><h2>Salus Receipt Agent</h2>
    {state && <p className="meta">{claimMessages[state]}</p>}
    <h3>Connectors</h3><ul><li>GitHub Copilot</li><li>Valetodo receipt store</li>{insurer&&<li>{insurers[insurer].name} private browser</li>}</ul>
    <h3>Skill</h3><ul><li>Read receipts and submit approved insurance claims</li></ul>
  </aside>;
}

function ClaimScreen({visit,file,data,reload}:{visit:Visit;file?:Attachment;data:InboxData;reload:()=>Promise<void>}) {
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [recording,setRecording]=useState(false);
  const [draft,setDraft]=useState<ReceiptReading>();
  const [reading,setReading]=useState(false);
  const autoRead=useRef(false);
  const insurer=visit.insurer ?? data.claims?.insurer ?? null;
  const state=data.claims?.runs.find(run=>run.visit_id===visit.id)?.state;
  const running=state==="running" || state==="submitting";
  const final=unreimbursed(visit);
  const canSubmit=visit.status==="receipt_received" && !!file && insurer!==null && insurer!=="other" && data.claims?.agent;
  const manual=insurer && insurer!=="other" && data.claims?.browser && file
    ? `/inbox/private-browser?provider=${insurer}&visit=${visit.id}&receipt=${file.id}&open=1` : null;
  const read=useCallback(async()=>{
    if (!file?.id) return;
    setReading(true);setError("");
    try {setDraft(await request<ReceiptReading>("?action=read-receipt",{id:visit.id,receipt:file.id}));await reload();}
    catch (problem) {setError(problem instanceof Error?problem.message:"Could not read the receipt.");}
    finally {setReading(false);}
  },[file?.id,visit.id,reload]);
  useEffect(()=>{
    if (!autoRead.current && route.get("read")==="1" && file?.mime && previewType.test(file.mime) && !running) {
      autoRead.current=true;void read();
    }
  },[file?.mime,read,running]);
  useEffect(()=>{
    if (!running) return;
    const timer=window.setInterval(()=>void reload(),1500);
    return ()=>window.clearInterval(timer);
  },[running,reload]);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || pending) return;
    const form=new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      await request("?action=submit-claim",{id:visit.id,receipt:file.id,amount:toCents(form.get("amount")),
        date:form.get("date"),practitioner:form.get("practitioner"),treatment:form.get("treatment"),approved:form.get("approval")==="on",
        insurer:insurer && insurer!=="other" ? insurer : undefined});
      await reload();
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not start submission."); }
    finally { setPending(false); }
  }
  async function settlement(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form=new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      await request("?action=update",{id:visit.id,status:"settled",amount:visit.amount??toCents(form.get("amount")),reimbursed:toCents(form.get("reimbursed"))});
      await reload();
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not save the settlement."); }
    finally { setPending(false); }
  }
  if (final!==null) {
    return <div className="flow-columns"><section className="detail flow-card"><span className="flow-icon"><Symbol name="check"/></span>
      <h1>{visit.reference?"Claim submitted":"Settlement recorded"}</h1><VisitSummary visit={visit}/>
      {visit.reference&&<div className="flow-reference"><span>Claim reference</span><strong>{visit.reference}</strong></div>}
      <dl className="flow-breakdown"><div><dt>Receipt total</dt><dd>{money(visit.amount!)}</dd></div><div><dt>Insurer paid</dt><dd>{money(visit.reimbursed!)}</dd></div></dl>
    </section><section className="detail flow-card"><h2>Revenue review</h2><p className="meta">Unreimbursed expense</p><p className="flow-value">{money(final)}</p>
      {final>0 && <a className="flow-button primary" href={visitPath("tax-claim")}>Review tax claim</a>}</section></div>;
  }
  const hasOutcome=visit.reference || visit.status==="submission_unknown";
  return <div className="flow-columns claim-columns"><section className="detail flow-card"><h1>{hasOutcome ? (visit.reference?"Claim submitted":"Check claim submission") : "Insurance claim"}</h1>
    <VisitSummary visit={visit}/>{error && <p className="error" role="alert">{error}</p>}
    {running && insurer && insurer!=="other" ? <PortalView provider={insurer}/> :
      hasOutcome ? <>{visit.reference && <div className="flow-reference"><span>Claim reference</span><strong>{visit.reference}</strong></div>}
        {visit.reference ? recording ? <form className="form flow-claim-form" onSubmit={settlement}>
          {visit.amount===null && <label>Amount paid (€)<input name="amount" type="number" min="0" max="100000" step=".01" required/></label>}
          <label>Final amount paid by your insurer (€)<input name="reimbursed" type="number" min="0" max={visit.amount===null?100000:visit.amount/100} step=".01" defaultValue={visit.reimbursed===null?"":visit.reimbursed/100} required/></label>
          <button className="flow-button primary" disabled={pending}>Save settlement</button></form> :
          <button className="flow-button primary" onClick={()=>setRecording(true)}>Record settlement</button> :
          <a className="flow-button primary" href={inbox+"&manage=1"}>Check insurer outcome</a>}</> :
      <>{file && <ReceiptPreview saved={file}/>}
        {file?.mime && previewType.test(file.mime) && canSubmit && <button className="secondary flow-button" type="button" onClick={()=>void read()} disabled={reading}>{reading?"Reading receipt with Copilot…":"Read screenshot with Copilot"}</button>}
        {canSubmit && (retrySignIn && state==="sign_in" || !["sign_in","review","unavailable"].includes(state ?? "")) ? <form key={draft?"copilot":"visit"} className="form flow-claim-form" onSubmit={submit}>
          <label>Clinic or provider<input name="practitioner" required maxLength={120} defaultValue={draft?.practitioner??visit.provider}/></label>
          <label>Treatment date<input name="date" type="date" required max={dayFormat.format(new Date())} defaultValue={draft?.date??dayFormat.format(new Date(visit.occurred_at))}/></label>
          <label>Treatment<select name="treatment" required defaultValue={draft?.treatment??route.get("treatment")??""}><option disabled value="">Choose treatment</option>{treatments.map(name=><option key={name}>{name}</option>)}</select></label>
          <label>Receipt amount (€)<input name="amount" type="number" min=".01" max="100000" step=".01" required defaultValue={(draft?.amount??visit.amount)===null?"":((draft?.amount??visit.amount!)/100).toFixed(2)}/></label>
          <label className="consent"><input type="checkbox" name="approval" required/> I authorise GitHub Copilot to use this receipt and Valetodo to submit this claim to my insurer.</label>
          <button className="primary flow-button" disabled={pending || reading}>{pending?"Starting submission…":"Submit claim"}</button>
        </form> : manual ? <a className="flow-button primary" href={manual}>{state==="sign_in"?"Sign in to your insurer":"Open insurer with receipt"}</a>
          : !file ? <a className="flow-button primary" href={visitPath("receipt")}>Add a receipt</a> : <a className="flow-button primary" href="/inbox/connections">Connect your insurer</a>}
      </>}
  </section><AgentPanel state={state} insurer={insurer}/></div>;
}

function TaxScreen({visit,file,data,reload}:{visit:Visit;file?:Attachment;data:InboxData;reload:()=>Promise<void>}) {
  const balance=unreimbursed(visit);
  const today=Number(yearFormat.format(new Date()));
  const [year,setYear]=useState(visit.tax_year ?? Number(yearFormat.format(new Date(visit.occurred_at))));
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [category,setCategory]=useState("");
  const state=data.revenue?.state;
  const running=state==="running" || state==="saving";
  const portal=data.claims?.browser ? `/inbox/private-browser?provider=revenue&open=1&taxVisit=${visit.id}` : revenuePortal;
  const automated=Boolean(file && data.claims?.agent && data.claims?.browser);
  useEffect(()=>{
    if (!running) return;
    const timer=window.setInterval(()=>void reload(),1500);
    return ()=>window.clearInterval(timer);
  },[running,reload]);
  if (balance===null || balance<=0) return <section className="detail flow-card"><h1>Tax credit claim</h1>
    <p className="meta">{balance===0?"There is no unreimbursed amount on this visit.":"Record the final insurer settlement to review this expense."}</p></section>;
  const allowed=Number.isInteger(year) && year>=today-4 && year<=today;
  async function proceed(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allowed || pending) return;
    setPending(true);
    setError("");
    try {
      const form=new FormData(event.currentTarget);
      const eligible=toCents(form.get("eligible"));
      if (automated && category==="general" && eligible===balance && file) {
        await request("?action=record-revenue",{id:visit.id,year,eligible,receipt:file.id,date:form.get("date"),category,approved:true});
        await reload();
      } else {
        await request("?action=tax",{id:visit.id,year,eligible});
        location.assign(portal);
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the Revenue draft.");
    } finally {
      setPending(false);
    }
  }
  return <div className="flow-columns tax-columns"><section className="detail flow-card"><img className="flow-revenue-icon" src={revenueIcon} alt="Revenue"/>
    <h1>Tax credit claim</h1><p className="meta">Health expenses · Revenue myAccount</p>
    <VisitSummary visit={visit}/><dl className="flow-breakdown">
      <div><dt>Receipt total</dt><dd>{money(visit.amount!)}</dd></div><div><dt>Insurer paid</dt><dd>{money(visit.reimbursed!)}</dd></div>
      </dl><div className="flow-reference"><span>Unreimbursed expense</span><strong>{money(balance)}</strong></div>
  </section><section className="detail flow-card"><h2>{state==="saved"?"Receipt added to Revenue":"Review your claim"}</h2>
  {running ? <><p className="meta">Copilot is entering the expense and attaching the receipt in myAccount.</p><PortalView provider="revenue"/></>
    : state==="saved" || state==="unknown" ? <><p className="meta">{state==="saved"?"Continue in myAccount to review and sign your tax credit claim.":"Check the Receipts Tracker for this expense before uploading again."}</p><a className="primary flow-button" href={portal}>Open Revenue myAccount</a></>
    : <form className="form flow-claim-form" onSubmit={proceed}>
    {automated && <label>Expense category<select name="category" required value={category} onChange={event=>setCategory(event.target.value)}><option value="" disabled>Choose category</option><option value="general">General health expense</option><option value="special">Dental, nursing home or another category</option></select></label>}
    {automated && category==="general" && <label>Date paid<input name="date" type="date" required max={dayFormat.format(new Date())} defaultValue={dayFormat.format(new Date(visit.occurred_at))}/></label>}
    <label>Tax year paid<input name="year" type="number" min={today-4} max={today} value={Number.isNaN(year)?"":year} onChange={event=>setYear(event.target.valueAsNumber)} required/></label>
    <label>Qualifying expense (€)<input name="eligible" type="number" min=".01" max={(balance/100).toFixed(2)} step=".01" inputMode="decimal" defaultValue={((visit.tax_eligible ?? balance)/100).toFixed(2)} required/></label>
    <label className="consent"><input type="checkbox" required/> I’ve checked that this expense qualifies and hasn’t been claimed.</label>
    {state && <p className="meta">{state==="sign_in"?"Sign in to myAccount, save the browser session, then try again.":"The agent stopped before adding the receipt. Check the open page or try again."}</p>}
    <p className="meta">{automated && category==="general"?"GitHub Copilot uses the receipt to add the expense in myAccount. You review and sign the tax credit claim there.":"Review and submit in Revenue myAccount."}</p>
    {state && <a href={portal}>Open Revenue myAccount</a>}
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary flow-button" disabled={!allowed || pending}>{pending?"Starting…":automated && category==="general"?"Add receipt to Revenue with Copilot":"Continue to Revenue"}</button>
  </form>}</section></div>;
}

export default function VisitFlow({page}:{page:Page}) {
  return page==="receipt" && !visitId ? <StandaloneReceipt/> : <VisitDetails page={page}/>;
}

function VisitDetails({page}:{page:Page}) {
  const [data,setData]=useState<InboxData>();
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  const reload=useCallback(async()=>{
    try {
      setData(await request<InboxData>(`?visit=${encodeURIComponent(visitId)}`));
      setError("");
    } catch (problem) { setError(problem instanceof Error ? problem.message : "Could not load the visit."); }
    finally { setLoading(false); }
  },[]);
  useEffect(()=>{void reload();},[reload]);
  const visit=data?.visits.find(item=>item.id===visitId && item.status!=="dismissed");
  const file=data?.files.find(item=>item.visit_id===visitId && (!receiptId || item.id===receiptId));
  return <main className={`app app-flow salus-shell ${page==="claim"?"salus-demo":"salus-narrow"}`}><header className="topbar"><SalusBrand/>
    <a className="flow-back" href={inbox}>Back to visit</a></header>
    {loading ? <p className="flow-loading meta" role="status">Loading visit…</p> : error || !visit || !data
      ? <section className="detail flow-card"><h1>Visit unavailable</h1><p className="meta">{error}</p></section>
      : page==="receipt" ? <ReceiptScreen visit={visit}/> : <>
        {page==="claim" ? <ClaimScreen visit={visit} file={file} data={data} reload={reload}/> : <TaxScreen visit={visit} file={file} data={data} reload={reload}/>}
        {page==="claim" && data.copilot && <section className="detail flow-card"><h2>Copilot sessions</h2>
          {([['Receipt reading',data.copilot.read],['Insurer claim',data.copilot.claim]] as const).map(([label,trace])=>{
            if (!trace) return null;
            const sent=trace.attachment && data.files.find(item=>item.id===trace.receiptId && item.visit_id===visit.id);
            return <details key={label}>
              <summary>{label}</summary><p className="meta">Session {trace.session}</p>
              {sent && <><p>Receipt sent to Copilot</p><ReceiptPreview saved={sent}/></>}
              {trace.actions.length>0 && <p className="meta">Browser actions: {trace.actions.join(", ")}</p>}
              <p><strong>Copilot</strong></p><p>{trace.reply}</p>
            </details>;
          })}
        </section>}
        <AgentActivity items={data.activity?.filter(item=>item.visit_id===visit.id && item.kind===(page==="claim"?"insurer_submitted":"revenue_receipt_added"))??[]} panel/>
      </>}</main>;
}
