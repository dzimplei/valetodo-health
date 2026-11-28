import React from "react";
import { createRoot } from "react-dom/client";
import History from "./inbox";
import VisitFlow from "./visit-flow";
import { SalusTheme } from "./salus-ui";

const page = location.pathname.split("/").at(-1);
const route = new URLSearchParams(location.search);
const history = page === "history" || ["expenses","claims"].includes(route.get("tab") ?? "");
const upload = page === "receipt" || (page !== "claim" && page !== "tax-claim" && !route.has("visit"));

createRoot(document.getElementById("root")!).render(
  <SalusTheme>{history ? <History/> : <VisitFlow upload={upload}/>}</SalusTheme>,
);
