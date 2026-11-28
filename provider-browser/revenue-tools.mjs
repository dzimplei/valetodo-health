const candidates='a[href],button,input:not([type=hidden]),select,[role=button]';
const navigation=/^(?:receipts tracker|manage receipts|add (?:a )?(?:new )?receipt)$/i;
const saveReceipt=/^add receipt$/i;
const testSubmit=/^submit test tax credit$/i;
const clean=value=>value.replace(/\s*[→+*]+\s*$/g,"").trim();

export function createRevenueTools(currentPage,isOfficial,sandbox,showCursor) {
  let snapshot;
  let attachmentSet=false;
  let attempted=false;
  const fieldValues=new Set();

  async function inspect(page) {
    const observed=await page.locator(candidates).evaluateAll(nodes=>{
      const visible=e=>e.getClientRects().length && getComputedStyle(e).visibility==="visible";
      const norm=value=>(value??"").replace(/\s+/g," ").trim().slice(0,130);
      const labelFor=node=>[...(node.labels??[])].map(label=>{
        const copy=label.cloneNode(true);
        copy.querySelectorAll("select,input,button").forEach(child=>child.remove());
        return copy.textContent;
      }).join(" ");
      const controls=[];
      for (const [index,node] of nodes.entries()) {
        const type=node.getAttribute("type")??"";
        if ((!visible(node) && type!=="file") || node.matches(":disabled,[aria-disabled=true]")) continue;
        const group=node.closest("fieldset,[role=radiogroup]");
        const label=norm(node.getAttribute("aria-label") || labelFor(node) || node.innerText || node.getAttribute("placeholder") || (type==="submit"?node.value:""));
        const kind=type==="file"?"upload":node.matches("button,a,[role=button],[type=submit],[type=button]")?"button":node.matches("select")?"select":type==="radio"?"radio":"field";
        const refundContext=type==="radio"?norm((group??node.parentElement?.parentElement)?.textContent):"";
        const hint=norm([node.name,node.id,node.getAttribute("placeholder"),label].filter(Boolean).join(" "));
        controls.push({index,kind,label,hint,type,refundContext});
        if (controls.length>=140) break;
      }
      const body=document.body?.innerText.slice(0,20000)??"";
      const headings=[...document.querySelectorAll("h1,h2,h3")].filter(visible).map(x=>norm(x.innerText)).join("\n");
      return {controls,body,headings,password:[...document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"]')].some(visible)};
    });
    const login=observed.password || /^(?:sign in|verify your identity|security check|access denied|just a moment)\b/im.test(observed.headings);
    const requiresReview=/\b(?:declaration|secure sign and submit|review (?:and|&) submit|declare income)\b/i.test(observed.headings);
    const receiptSaved=attempted && /\b(?:receipt added successfully|receipt (?:has been )?(?:added|saved) successfully|successfully added (?:your |the )?receipt)\b/i.test(observed.body);
    const reference=sandbox && /\btest tax credit submitted\b/i.test(observed.body)
      ? /\bTAX-SAMPLE-[A-F0-9]+\b/.exec(observed.body)?.[0]??null : null;
    const addForm=/\b(?:add (?:a |new )?receipt|enter expense date paid|date expense paid)\b/i.test(observed.headings+"\n"+observed.body) &&
      /\b(?:amount paid by you|expense detail)\b/i.test(observed.body) && /\b(?:upload receipt documents|refund from a third party|refund due or received)\b/i.test(observed.body);
    const tracker=/\b(?:receipts tracker|manage receipts|paye services|manage my record)\b/i.test(observed.headings+"\n"+observed.body);
    const actions=[];
    if (!login && !requiresReview) for (const element of observed.controls) {
      const {index,kind,hint,refundContext}=element;
      const label=clean(element.label);
      if (kind==="button") {
        if (addForm && !receiptSaved && saveReceipt.test(label) || sandbox && receiptSaved && testSubmit.test(label)) actions.push({index,op:"submit",label});
        else if (tracker && navigation.test(label)) actions.push({index,op:"click",label});
      } else if (addForm && !receiptSaved) {
        let field;
        if (kind==="upload") actions.push({index,op:"upload",label:"Upload receipt documents"});
        else if (kind==="radio" && /^(yes|no)$/i.test(label) && /refund|reimburse/i.test(hint+" "+refundContext)) {
          actions.push({index,op:"fill",field:"refundChoice",label});
        } else {
          if (kind==="select" && /sub.?category/i.test(hint)) field="subcategory";
          else if (kind==="select" && /category/i.test(hint)) field="category";
          else if (kind==="select" && /refund|reimburse/i.test(hint)) field="refundChoice";
          else if (kind==="field" && /refund|reimburse/i.test(hint)) field="reimbursed";
          else if (kind==="field" && /amount paid|amountPaid|\bamount\b/i.test(hint)) field="amount";
          else if (/\b(?:dd|day)\b|dateDay/i.test(hint)) field="day";
          else if (/\b(?:mm|month)\b|dateMonth/i.test(hint)) field="month";
          else if (/\b(?:yyyy|year)\b|dateYear/i.test(hint)) field="year";
          else if (kind==="field" && (element.type==="date" || /date expense paid/i.test(hint))) field="date";
          if (field) actions.push({index,op:"fill",field,label});
        }
      }
    }
    snapshot={page,url:page.url(),actions,controls:observed.controls,receiptSaved,reference,login,requiresReview};
    return {actions,receiptSaved,reference,login,requiresReview};
  }

  return async command=>{
    const page=currentPage();
    if (!page || !(sandbox?page.url()==="about:blank":isOfficial(page.url()))) throw Error("Revenue page is outside the receipt workflow");
    if (command.op==="inspect") return inspect(page);
    if (command.op==="reset") {
      snapshot=undefined;attachmentSet=false;attempted=false;fieldValues.clear();showCursor();return {};
    }
    if (!snapshot || snapshot.page!==page || snapshot.url!==page.url()) throw Error("Inspect the current Revenue page");
    // Resolve every action against the current allowed controls after dynamic form updates.
    await inspect(page);
    const action=snapshot.actions.find(item=>item.index===command.index && item.op===command.op && item.field===command.field);
    if (!action) throw Error("The Revenue control changed");
    const control=snapshot.controls.find(item=>item.index===action.index);
    const locator=page.locator(candidates).nth(action.index);
    const saved=snapshot.receiptSaved;
    snapshot=undefined;
    const timeout={timeout:6000};
    async function point() {
      const box=await locator.boundingBox({timeout:1200}).catch(()=>null);
      if (box) showCursor(box.x+box.width/2,box.y+box.height/2);
    }
    if (action.op==="click" && !attempted) {
      await locator.scrollIntoViewIfNeeded(timeout);await point();await locator.click(timeout);
    } else if (action.op==="fill" && !attempted && typeof command.value==="string" && command.value.length<=24) {
      const {value}=command;
      if (control.kind==="select") await locator.selectOption({label:value},timeout);
      else if (control.kind==="radio") {
        if (action.label.toLowerCase()!==value.toLowerCase()) throw Error("Select the matching reimbursement answer");
        await locator.check(timeout);
      } else await locator.fill(value,timeout);
      fieldValues.add(action.field);
      await point();
    } else if (action.op==="upload" && !attempted) {
      const file=command.file;
      if (!file || !/^(?:image\/(?:jpeg|png)|application\/pdf)$/.test(file.mime) || !/^receipt\.(?:jpg|png|pdf)$/.test(file.name)) throw Error("Unsupported Revenue attachment");
      const buffer=Buffer.from(file.data,"base64");
      if (!buffer.length || buffer.length>2_000_000) throw Error("Invalid Revenue attachment size");
      await locator.setInputFiles({name:file.name,mimeType:file.mime,buffer},timeout);await point();attachmentSet=true;
    } else if (action.op==="submit") {
      if (saved && sandbox && testSubmit.test(action.label)) { await point(); await locator.click(timeout); return {}; }
      const completeDate=fieldValues.has("date") || ["day","month","year"].every(field=>fieldValues.has(field));
      if (attempted || !saveReceipt.test(action.label) || !attachmentSet || !completeDate ||
          !["category","subcategory","amount"].every(field=>fieldValues.has(field))) throw Error("Revenue needs the approved expense and receipt");
      attempted=true;
      await point();await locator.click(timeout);
    } else throw Error("Unsupported Revenue action");
    return {ok:true};
  };
}
