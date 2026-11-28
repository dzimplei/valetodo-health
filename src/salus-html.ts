import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FlaskConical, Mail } from "lucide-react";
import { SalusBrand, SalusTabs } from "./salus-ui";

export const salusBrand=renderToStaticMarkup(createElement(SalusBrand));
export const salusTabs=(active:string)=>renderToStaticMarkup(createElement(SalusTabs,{active}));
export const mailIcon=renderToStaticMarkup(createElement(Mail,{size:18,"aria-hidden":true}));
export const testSetupIcon=renderToStaticMarkup(createElement(FlaskConical,{size:18,"aria-hidden":true}));
