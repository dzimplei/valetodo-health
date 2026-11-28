const controls = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=combobox]';
const navigation = /^(?:(?:make|submit|start|new|create|add)(?: a)? (?:new |outpatient |day.to.day |everyday )?claim|(?:my |view |outpatient |day.to.day |everyday )?claims|claim online|continue|next|next step|review(?: claim)?|(?:add|upload) (?:a |an )?(?:receipt|document|attachment)|add expense|back)$/i;
const submit = /^(?:submit|send)(?: my| this| the)? claim$/i;
const fields = {
  practitioner: /(?:provider|practitioner|clinic|doctor|consultant|dentist|therapist|practice|supplier)(?: name)?/i,
  date: /(?:date of (?:treatment|visit|appointment|service|receipt|expense|payment)|(?:treatment|visit|appointment|service|receipt|expense|payment) date|^date$)/i,
  amount: /(?:amount|cost|total paid|fee)/i,
  treatment: /(?:treatment|service|expense|benefit|claim) (?:type|category)|^(?:treatment|service|category)$/i,
};

export function createClaimTools(currentPage, allowed, demo, showCursor=()=>{}) {
  let view;
  let receiptAttached = false;
  let attempted = false;

  async function inspect(page) {
    const snapshot = await page.locator(controls).evaluateAll(nodes => {
      const normalize = value => (value || "").trim().replace(/\s+/g, " ").slice(0, 160);
      const visible = element => element.getClientRects().length && getComputedStyle(element).visibility === "visible";
      const labelText = element => {
        const copy=element.cloneNode(true);
        copy.querySelectorAll("input,select,textarea,button").forEach(node=>node.remove());
        return copy.textContent;
      };
      const observed = [];
      let requiresReview=false;
      for (const [index, element] of nodes.entries()) {
        const type = element.getAttribute("type") || "";
        if ((!visible(element) && type !== "file") || element.matches(":disabled, [aria-disabled=true]") || type === "password") continue;
        const labeledBy = (element.getAttribute("aria-labelledby") || "").split(/\s+/)
          .map(id => document.getElementById(id)?.textContent).filter(Boolean).join(" ");
        const label = normalize(element.getAttribute("aria-label") || labeledBy ||
          [...(element.labels || [])].map(labelText).join(" ") ||
          element.innerText || (element.tagName === "INPUT" && ["button","submit"].includes(type) ? element.value : "") ||
          element.getAttribute("placeholder"));
        const tag = element.tagName.toLowerCase();
        if (type==="checkbox" && (element.required || /\b(?:declare|certify|consent|terms|declaration)\b/i.test(label))) requiresReview=true;
        const kind = type === "file" ? "file" : tag === "select" ? "select" :
          ["a","button"].includes(tag) || ["button","submit"].includes(type) || ["button","link"].includes(element.getAttribute("role"))
            ? "button" : ["checkbox","radio","password","reset","image"].includes(type) ? type : "field";
        if (label || kind === "file") observed.push({ index, kind, label, type, options: kind === "select"
          ? [...element.options].filter(option => !option.disabled && option.value).map(option => normalize(option.label)).slice(0, 80) : [] });
        if (observed.length >= 100) break;
      }
      const body = (document.body?.innerText || "").slice(0, 24000);
      const title = [...document.querySelectorAll("h1,h2,h3,[role=heading]")].filter(visible).slice(0,12).map(element => normalize(element.innerText));
      const login = [...document.querySelectorAll('input[type="password"], input[autocomplete="one-time-code"]')].some(visible) ||
        /^(?:sign in|log in|verify your identity|security check|just a moment\.*|access denied|verify (?:that )?you are human|enter (?:your |the )?(?:security|verification) code)$/im.test(title.join("\n"));
      const success = /\b(?:successfully submitted|(?:claim|submission) (?:has been )?(?:submitted|received)|thank you for submitting)\b/i.test(body);
      const reference = success ? /\b(?:claim (?:reference(?: number)?|number|id)|submission reference)\s*[:#]?\s*([A-Z0-9-]{5,60})\b/i.exec(body)?.[1] : undefined;
      const settlement = success ? /Settlement: €(\d+)\.(\d\d) paid/.exec(body)?.slice(1) : undefined;
      return { controls: observed, login, requiresReview, success, reference: reference && /\d/.test(reference) ? reference : null, settlement };
    });
    view = { page, url: page.url(), ...snapshot };
    const actions=snapshot.controls.flatMap(control=>{
      const {index,kind,label,type,options}=control;
      if (kind==="file") return [{index,op:"upload",label:"Receipt"}];
      if (kind==="button" && submit.test(label)) return [{index,op:"submit",label:"Submit claim"}];
      if (kind==="button" && navigation.test(label)) return [{index,op:"click",label}];
      if (kind!=="field" && kind!=="select") return [];
      const field=Object.entries(fields).find(([name,pattern])=>pattern.test(label) && (kind!=="select" || name==="treatment"))?.[0];
      return field ? [{index,op:"fill",field,...(type==="date" ? {dateStyle:"iso"} : {}),...(options.length ? {isSelect:true} : {})}] : [];
    });
    return { ...snapshot, actions, reference: attempted ? snapshot.reference : null,
      settlement: demo && snapshot.settlement ? Number(snapshot.settlement[0])*100+Number(snapshot.settlement[1]) : undefined };
  }

  async function target(page, index) {
    if (!view || view.page !== page || view.url !== page.url() || !Number.isInteger(index)) throw Error("Inspect the current page first.");
    const previous = view.controls.find(control => control.index === index);
    const snapshot = await inspect(page);
    const next = snapshot.controls.find(control => control.index === index);
    if (view.login || !next || JSON.stringify(previous) !== JSON.stringify(next)) throw Error("The portal changed. Inspect again.");
    return { ...next, locator: page.locator(controls).nth(index) };
  }

  return async function operate(command) {
    const page = currentPage();
    if (!page || !(demo ? page.url() === "about:blank" : allowed(page.url()))) throw Error("The claim portal is unavailable.");
    if (command.op === "inspect") return inspect(page);
    if (command.op === "reset") {
      view = undefined;
      receiptAttached = false;
      attempted = false;
      showCursor();
      return {};
    }
    if (attempted) throw Error("Submission was already attempted.");
    const control = await target(page, command.index);
    const timeout = { timeout: 6000 };
    async function pointAt(locator) {
      const box=await locator.boundingBox({timeout:1500}).catch(()=>null);
      if (box) showCursor(box.x+box.width/2,box.y+box.height/2);
    }
    if (command.op === "click" && control.kind === "button" && navigation.test(control.label) && !submit.test(control.label)) {
      await control.locator.scrollIntoViewIfNeeded(timeout);
      await pointAt(control.locator);
      await control.locator.click(timeout);
    } else if (command.op === "fill" && Object.hasOwn(fields, command.field) && fields[command.field].test(control.label) &&
        typeof command.value === "string" && command.value.length <= 140) {
      if (control.kind === "field") {
        const value = command.field === "date" && control.type !== "date" && command.dateStyle !== "iso"
          ? command.value.split("-").reverse().join("/") : command.value;
        await control.locator.fill(value, timeout);
        await pointAt(control.locator);
      } else if (control.kind === "select" && command.field === "treatment") {
        const matching=control.options.filter(option=>option.toLowerCase()===command.value.toLowerCase());
        if (matching.length!==1) throw Error("Check the treatment category in the portal.");
        await control.locator.selectOption({ label: matching[0] }, timeout);
        await pointAt(control.locator);
      } else throw Error("Unsupported treatment control.");
    } else if (command.op === "upload" && control.kind === "file") {
      const file = command.file;
      if (!file || !/^(?:image\/(?:jpeg|png|heic|webp)|application\/pdf)$/.test(file.mime) ||
          !/^receipt\.(?:jpg|png|heic|webp|pdf)$/.test(file.name) || typeof file.data !== "string") throw Error("Invalid receipt.");
      const buffer = Buffer.from(file.data, "base64");
      if (!buffer.length || buffer.length > 10 * 1024 * 1024) throw Error("Invalid receipt size.");
      await control.locator.setInputFiles({ name: file.name, mimeType: file.mime, buffer }, timeout);
      await pointAt(control.locator);
      receiptAttached = true;
    } else if (command.op === "submit" && receiptAttached && !view.requiresReview && control.kind === "button" && submit.test(control.label)) {
      // Set this before clicking: the portal can accept a request even if the browser times out.
      attempted = true;
      await control.locator.scrollIntoViewIfNeeded(timeout);
      await pointAt(control.locator);
      await control.locator.click(timeout);
    } else throw Error("This control is outside the claim workflow.");
    view = undefined;
    return { ok: true };
  };
}
