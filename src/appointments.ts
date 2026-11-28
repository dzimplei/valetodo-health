import { z } from "zod";
import { env } from "./storage";
import { receiveSignal } from "./inbox-api";
import { healthcareAppointment } from "./health-signals";

const event=z.object({
  source:z.enum(["calendar","gmail"]),
  externalId:z.string().trim().min(1).max(200),
  provider:z.string().trim().min(1).max(120).optional(),
  endsAt:z.string().datetime({offset:true}).optional(),
  cancelled:z.boolean().default(false),
});
export function saveAppointment(value: unknown) {
  const parsed=event.safeParse(value);
  if (!parsed.success) return false;
  const data=parsed.data;
  if (data.cancelled) {
    env.DB.prepare("UPDATE scheduled_appointments SET state='cancelled' WHERE source=? AND external_id=? AND state='pending'")
      .bind(data.source,data.externalId).run();
    return true;
  }
  if (!data.provider || !data.endsAt) return false;
  const stamp=new Date(data.endsAt);
  if (stamp.getTime()<Date.now()-30*86400_000 || stamp.getTime()>Date.now()+180*86400_000) return false;
  env.DB.prepare(`INSERT INTO scheduled_appointments VALUES (?,?,?,?,'pending') ON CONFLICT(source,external_id)
    DO UPDATE SET provider=excluded.provider,ends_at=excluded.ends_at,state='pending' WHERE state!='done'`)
    .bind(data.source,data.externalId,data.provider,stamp.toISOString()).run();
  return true;
}
export async function processAppointments() {
  const due=env.DB.prepare("SELECT source,external_id,provider,ends_at FROM scheduled_appointments WHERE state='pending' AND ends_at<=? ORDER BY ends_at LIMIT 30")
    .bind(new Date().toISOString()).all<{source:string;external_id:string;provider:string;ends_at:string}>().results;
  for (const row of due) {
    const response=await receiveSignal({source:row.source,externalId:row.external_id,provider:row.provider,occurredAt:row.ends_at,confirmed:Boolean(healthcareAppointment(row.provider))});
    if (response.ok) env.DB.prepare("UPDATE scheduled_appointments SET state='done' WHERE source=? AND external_id=? AND state='pending'")
      .bind(row.source,row.external_id).run();
  }
}
