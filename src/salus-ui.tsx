import React, { type ReactNode } from "react";
import { Theme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import { Button } from "@astryxdesign/core/Button";
import { Bell, Heart, History, Plus } from "lucide-react";

export function SalusTheme({ children }: {children:ReactNode}) {
  return <Theme theme={neutralTheme} mode="light">{children}</Theme>;
}

export function SalusBrand({connect=false}:{connect?:boolean} = {}) {
  return <a className="brand" href={connect ? "/inbox/connections?step=sources" : "/inbox"}
    aria-label={connect ? "Salus connections" : undefined} title={connect ? "Set up connections" : undefined}>
    <span className="mark" aria-hidden="true"><Heart size={16} fill="currentColor"/></span>Salus
  </a>;
}

export function SalusSignOut() {
  return <Button label="Sign out" href="/inbox/signout" variant="secondary" size="md"/>;
}

const tabs = {
  receipts: {href:"/inbox", label:"Receipts", Icon:Plus},
  notifications: {href:"/inbox?view=notifications", label:"Notifications", Icon:Bell},
  history: {href:"/inbox?view=history", label:"History", Icon:History},
};
type SalusTab = keyof typeof tabs;

export function SalusNavigation({active}:{active:SalusTab}) {
  function tabLink(key:SalusTab) {
    const {href,label,Icon}=tabs[key];
    return <a key={key} href={href} aria-current={key===active?"page":undefined} data-tab={key}>
      <span className="receipt-tab-icon" aria-hidden="true"><Icon size={22}/></span><span>{label}</span>
    </a>;
  }
  return <header className="receipt-header">
    <SalusBrand connect/>
    <nav className="receipt-navigation receipt-navigation-desktop" aria-label="Main navigation">
      {(["receipts","notifications","history"] as const).map(tabLink)}
    </nav>
    <nav className="receipt-navigation receipt-navigation-mobile" aria-label="Main navigation">
      {(["history","receipts","notifications"] as const).map(tabLink)}
    </nav>
    <SalusSignOut/>
  </header>;
}
