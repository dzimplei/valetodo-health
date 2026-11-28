import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SalusBrand, SalusTabs } from "./salus-ui";

export const salusBrand=renderToStaticMarkup(createElement(SalusBrand));
export const salusTabs=(active:string)=>renderToStaticMarkup(createElement(SalusTabs,{active}));
