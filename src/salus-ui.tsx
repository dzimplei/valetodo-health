import React, { type ReactNode } from "react";
import { Theme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import { Button } from "@astryxdesign/core/Button";
import { Bell, Heart, History, Plus } from "lucide-react";

export function SalusTheme({ children }: {children:ReactNode}) {
  return <Theme theme={neutralTheme} mode="light">{children}</Theme>;
}

export function SalusBrand() {
  return <a className="brand" href="/inbox"><span className="mark" aria-hidden="true"><Heart size={16} fill="currentColor"/></span>Salus</a>;
}

export function SalusSignOut() {
  return <Button label="Sign out" href="/inbox/signout" variant="secondary" size="md"/>;
}

export function SalusNavigation({active}:{active:"receipts"|"notifications"|"history"}) {
  const tabs=[["history","/inbox?view=history","History",History],["receipts","/inbox","Receipts",Plus],
    ["notifications","/inbox?view=notifications","Notifications",Bell]] as const;
  return <header className="receipt-header">
    <SalusBrand/>
    <nav className="receipt-navigation" aria-label="Main navigation">
      {tabs.map(([key,href,label,Icon])=><a key={key} href={href} aria-current={key===active?"page":undefined} data-tab={key}>
        <span className="receipt-tab-icon" aria-hidden="true"><Icon size={22}/></span><span>{label}</span>
      </a>)}
    </nav>
    <SalusSignOut/>
  </header>;
}
