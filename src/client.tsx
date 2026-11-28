import React from "react";
import { createRoot } from "react-dom/client";
import Inbox from "./inbox";
import VisitFlow from "./visit-flow";

const page = location.pathname.split("/").at(-1);
const route = new URLSearchParams(location.search);
const receiptPage = page === "receipt" || (route.get("tab") === "add" && !route.has("visit"));
const detailPage = page === "claim" || page === "tax-claim" || route.has("visit");

createRoot(document.getElementById("root")!).render(
  receiptPage || detailPage ? <VisitFlow upload={receiptPage}/> : <Inbox/>,
);
