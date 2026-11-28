import React from "react";
import { createRoot } from "react-dom/client";
import Inbox from "./inbox";
import VisitFlow from "./visit-flow";
const page=location.pathname.split("/").at(-1);
createRoot(document.getElementById("root")!).render(page==="receipt" || page==="claim" || page==="tax-claim"
  ? <VisitFlow page={page} /> : <Inbox signOut="/inbox/signout" />);
