import React from "react";
import { createRoot } from "react-dom/client";
import History from "./inbox";
import VisitFlow from "./visit-flow";
import { SalusTheme } from "./salus-ui";

const route = new URLSearchParams(location.search);
const history = route.get("view") === "history" || ["expenses","claims"].includes(route.get("tab") ?? "");
const upload = route.get("upload") === "1" || !route.has("visit");

createRoot(document.getElementById("root")!).render(
  <SalusTheme>{history ? <History/> : <VisitFlow upload={upload}/>}</SalusTheme>,
);
