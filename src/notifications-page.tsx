import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Text";
import { pushStatus, receiptReminders } from "./notifications";
import { SalusNavigation } from "./salus-ui";

const date=new Intl.DateTimeFormat("en-IE",{dateStyle:"medium",timeZone:"Europe/Dublin"});

export function notificationsPage() {
  const {key}=pushStatus();
  const reminders=receiptReminders();
  return renderToStaticMarkup(<main className="app receipt-app" data-notification-key={key}>
    <SalusNavigation active="notifications"/>
    <header className="receipt-heading"><Heading level={1}>Notifications</Heading></header>
    <section className="receipt-panel">
      <Heading level={2}>This device</Heading>
      <p id="device-notification-status" className="meta" role="status">Checking notification settings…</p>
      <footer className="receipt-actions">
        <Button id="device-notification-enable" label="Enable notifications" variant="primary" hidden/>
        <Button id="device-notification-test" label="Send a test" variant="primary" hidden/>
        <Button id="device-notification-disable" label="Turn off" hidden/>
      </footer>
    </section>
    <section className="receipt-panel">
      <Heading level={2}>Receipt reminders</Heading>
      {reminders.length===0 ? <p className="meta">No receipt reminders yet.</p> : <ul className="setup-rows">
        {reminders.map(item=>{
          const pending=item.status==="check_visit" || item.status==="needs_receipt";
          const status=!pending ? "Receipt added" : item.delivered_at ? "Notification sent" :
            item.attempts>=10 ? "Notification not delivered" : "Waiting to send";
          return <li className="reminder-row" key={item.id}>
            <span><strong>{item.provider}</strong><small className="meta">{date.format(new Date(item.occurred_at))} · {status}</small></span>
            {pending && <Button label="Add receipt" href={"/inbox?upload=1&visit="+item.id}/>}
          </li>;
        })}
      </ul>}
    </section>
    <footer className="receipt-actions"><a href="/inbox/connections?step=sources">Manage connections</a><a href="/inbox/signout">Sign out</a></footer>
  </main>);
}
