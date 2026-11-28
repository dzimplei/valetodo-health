import { randomUUID } from "node:crypto";
import { env, openSealed, seal } from "./storage";

type Kind="insurer_submitted"|"revenue_receipt_added"|"demo_insurer_submitted"|"demo_revenue_filed";
export type ActivityImage={image?:Buffer;type?:string};
export type AgentActivityItem={id:string;visit_id:string|null;kind:Kind;provider:string;clinic:string|null;
  amount:number;reference:string|null;recorded_at:string;screenshot:boolean};
const maxImageBytes=1_700_000;

type Entry={id:string;visit:string|null;kind:Kind;provider:string;amount:number;reference?:string|null;frame?:ActivityImage|null};
export function activityStatement(entry:Entry) {
  const {id,visit,kind,provider,amount,reference,frame}=entry;
  const type=frame?.type;
  const png=type==="image/png" && frame?.image?.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const jpeg=type==="image/jpeg" && frame?.image?.[0]===255 && frame.image[1]===216 && frame.image[2]===255;
  const data=(png || jpeg) && frame?.image && frame.image.length<=maxImageBytes ? seal(frame.image,`agent-capture:${id}`) : null;
  return env.DB.prepare(`INSERT INTO agent_activity(id,visit_id,kind,provider,amount,reference,recorded_at,image_type,image_data)
    SELECT ?,?,?,?,?,?,?,?,? WHERE CASE ?
      WHEN 'insurer_submitted' THEN EXISTS(SELECT 1 FROM claim_runs WHERE visit_id=? AND run_id=? AND state='submitted')
      WHEN 'revenue_receipt_added' THEN EXISTS(SELECT 1 FROM revenue_runs WHERE visit_id=? AND run_id=? AND state='saved')
      ELSE 1 END ON CONFLICT(id) DO NOTHING`)
    .bind(id,visit,kind,provider,amount,reference??null,new Date().toISOString(),data?type!:null,data,kind,visit,id,visit,id);
}

export function saveDemoActivity(entry:Omit<Entry,"id"|"visit">) {
  const id=randomUUID();
  env.DB.batch([
    activityStatement({...entry,id,visit:null}),
    env.DB.prepare(`DELETE FROM agent_activity WHERE id IN (
      SELECT id FROM agent_activity WHERE visit_id IS NULL ORDER BY recorded_at DESC,id DESC LIMIT -1 OFFSET 12
    )`).bind(),
  ]);
  return id;
}

export function getAgentActivity(visit?:string) {
  const rows=env.DB.prepare(`SELECT a.id,a.visit_id,a.kind,a.provider,a.amount,a.reference,a.recorded_at,
      v.provider AS clinic,a.image_type IS NOT NULL AS screenshot
    FROM agent_activity a LEFT JOIN visits v ON v.id=a.visit_id
    WHERE (? IS NULL OR a.visit_id=?) AND (a.visit_id IS NULL OR (v.owner='owner' AND v.status!='dismissed'))
    ORDER BY a.recorded_at DESC,a.id DESC LIMIT 30`)
    .bind(visit??null,visit??null).all<Omit<AgentActivityItem,"screenshot"> & {screenshot:number}>().results;
  return rows.map(row=>({...row,screenshot:Boolean(row.screenshot)}));
}

export function getAgentScreenshot(id:string) {
  const row=env.DB.prepare(`SELECT a.image_type,a.image_data FROM agent_activity a LEFT JOIN visits v ON v.id=a.visit_id
    WHERE a.id=? AND a.image_type IS NOT NULL AND (a.visit_id IS NULL OR (v.owner='owner' AND v.status!='dismissed'))`)
    .bind(id).first<{image_type:string;image_data:Uint8Array}>();
  return row ? {type:row.image_type,data:openSealed(Buffer.from(row.image_data),`agent-capture:${id}`)} : null;
}
