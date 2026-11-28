import React from "react";
import { FileText, Heart, Home, List, Plus, Settings } from "lucide-react";

export function SalusBrand() {
  return <a className="brand" href="/inbox"><span className="mark" aria-hidden="true"><Heart size={16} fill="currentColor"/></span>Salus</a>;
}

export function SalusSettings() {
  return <a className="salus-settings" href="/inbox/connections" aria-label="Connections and settings" title="Connections and settings"><Settings size={20}/></a>;
}

const tabs=[
  ["home",Home,"Home","/inbox"],
  ["expenses",List,"Expenses","/inbox?tab=expenses"],
  ["add",Plus,"Add","/inbox/receipt"],
  ["claims",FileText,"Claims","/inbox?tab=claims"],
  ["connections",Settings,"Connect","/inbox/connections"],
] as const;

export function SalusTabs({ active }: {active:string}) {
  return <nav className="salus-tabs" aria-label="Main navigation">{tabs.map(([id,Icon,label,href])=>
    <a key={id} href={href} aria-current={active===id ? "page" : undefined}>
      <span className={id==="add" ? "salus-add" : undefined}><Icon size={id==="add" ? 24 : 21} aria-hidden="true"/></span>{label}
    </a>)}</nav>;
}
