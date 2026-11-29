import { createElement, type InputHTMLAttributes } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button, type ButtonProps } from "@astryxdesign/core/Button";
import { TextInput, type TextInputProps } from "@astryxdesign/core/TextInput";
import { FlaskConical, Images, Mail, WalletCards } from "lucide-react";
import { SalusBrand, SalusNavigation, SalusSignOut } from "./salus-ui";

export const salusBrand=renderToStaticMarkup(createElement(SalusBrand));
export const salusSignOut=renderToStaticMarkup(createElement(SalusSignOut));
export const receiptNavigation=renderToStaticMarkup(createElement(SalusNavigation,{active:"receipts"}));
export const mailIcon=createElement(Mail,{size:18,"aria-hidden":true});
export const testSetupIcon=createElement(FlaskConical,{size:18,"aria-hidden":true});
export const walletIcon=renderToStaticMarkup(createElement(WalletCards,{size:16,"aria-hidden":true}));
export const photosIcon=renderToStaticMarkup(createElement(Images,{size:16,"aria-hidden":true}));

export function renderButton(props:ButtonProps) {
  return renderToStaticMarkup(createElement(Button,{size:"lg",...props}));
}

type ServerTextInput = Omit<TextInputProps,"value"> & Pick<InputHTMLAttributes<HTMLInputElement>,"required"|"pattern"|"maxLength">;
export function renderTextInput(props:ServerTextInput) {
  return renderToStaticMarkup(createElement(TextInput,{value:"",size:"lg",...props}));
}
