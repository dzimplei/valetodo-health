import { Check } from "lucide-react";
import type { AgentActivityItem } from "./agent-activity";
import { insurers, type Insurer } from "./insurers";

const currency=new Intl.NumberFormat("en-IE",{style:"currency",currency:"EUR"});
const date=new Intl.DateTimeFormat("en-IE",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Dublin"});

export function AgentActivity({items,showEmpty=false,panel=false,linkClaims=false}:{items:AgentActivityItem[];showEmpty?:boolean;panel?:boolean;linkClaims?:boolean}) {
  if (!items.length && !showEmpty) return null;
  return <section className={panel?"detail agent-activity agent-activity-feed":"agent-activity"} aria-label="Agent activity">
    <h2>Agent activity</h2>
    {!items.length && <p className="meta">Confirmed claims and Revenue uploads will appear here.</p>}
    {items.length>0 && <ol className="agent-activity-list">{items.map(item=>{
      const test=item.visit_id===null;
      const tax=item.kind==="revenue_receipt_added" || item.kind==="demo_revenue_filed";
      const provider=tax ? test ? "Revenue sandbox" : "Revenue myAccount" : test ? "Sample insurer" : insurers[item.provider as Insurer]?.name ?? "Insurer";
      const title=tax ? test ? "Test tax credit submitted" : "Receipt added to Revenue" : test ? "Test insurance claim submitted" : "Insurance claim submitted";
      const image=`/inbox/api?agentScreenshot=${item.id}`;
      const details=item.visit_id ? `/inbox/${tax?"tax-claim":"claim"}?visit=${item.visit_id}` : "";
      return <li key={item.id}>
        <span className="agent-activity-icon" aria-hidden="true"><Check size={16}/></span>
        <div className="agent-activity-result">
          <div className="agent-activity-title"><strong>{linkClaims && details ? <a href={details}>{title}</a> : title}</strong>{test && <span>Sandbox</span>}</div>
          <p className="meta">{provider}{item.clinic ? ` · ${item.clinic}` : ""} · {currency.format(item.amount/100)}{tax && " expense"}</p>
          <p className="agent-activity-metadata meta"><time dateTime={item.recorded_at}>{date.format(new Date(item.recorded_at))}</time>
            {item.reference && <span>Reference {item.reference}</span>}</p>
          {item.screenshot && <figure className="agent-capture"><a href={image} target="_blank" rel="noopener noreferrer" aria-label={`Open ${provider} confirmation screenshot`}>
            <img src={image} alt={`${provider} confirmation screenshot`} loading="lazy" decoding="async" width="1280" height="800"/>
          </a><figcaption className="meta">Browser confirmation</figcaption></figure>}
        </div>
      </li>;
    })}</ol>}
  </section>;
}
