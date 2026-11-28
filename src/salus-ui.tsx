import React, { type ReactNode } from "react";
import { Theme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import { Heart } from "lucide-react";

export function SalusTheme({ children }: {children:ReactNode}) {
  return <Theme theme={neutralTheme} mode="light">{children}</Theme>;
}

export function SalusBrand() {
  return <a className="brand" href="/inbox"><span className="mark" aria-hidden="true"><Heart size={16} fill="currentColor"/></span>Salus</a>;
}

export function SalusNavigation({active}:{active:"receipts"|"notifications"|"history"}) {
  const tabs=[["receipts","/inbox","Receipts"],["notifications","/inbox?view=notifications","Notifications"],
    ["history","/inbox?view=history","History"]] as const;
  return <header className="receipt-header">
    <SalusBrand/>
    <nav className="receipt-navigation" aria-label="Main navigation">
      {tabs.map(([key,href,label])=><a key={key} href={href} aria-current={key===active?"page":undefined}>{label}</a>)}
    </nav>
  </header>;
}
