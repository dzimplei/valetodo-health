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
