import React from "react";
import { createRoot } from "react-dom/client";
import Inbox from "./inbox";
createRoot(document.getElementById("root")!).render(<Inbox signOut="/inbox/signout" />);
