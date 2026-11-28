import React from "react";
import { Heart } from "lucide-react";

export function SalusBrand() {
  return <a className="brand" href="/inbox"><span className="mark" aria-hidden="true"><Heart size={16} fill="currentColor"/></span>Salus</a>;
}
