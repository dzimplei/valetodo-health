import { randomUUID } from "node:crypto";
import { z } from "zod";
import { accountId } from "./storage";
import type { Insurer } from "./insurers";

type Details = {
  kind: "insurer" | "revenue";
  amount: number;
  date: string;
  provider?: Insurer;
};
export type ClaimApproval = Details & { id: string; expiresAt: number };
export type ApproveClaim = (details: Details) => Promise<void>;
type Result = "approved" | "declined" | "expired";
type Pending = {
  approval: ClaimApproval;
  owner: string | null;
  visit?: string;
  finish: (result: Result) => void;
};
const pending = new Map<string, Pending>();
const lifetime = 2 * 60_000;
const decision = z.object({id:z.string().uuid(), approve:z.boolean()});

export class ClaimApprovalStopped extends Error {
  constructor(readonly reason: Exclude<Result, "approved">) {
    super("Claim approval " + reason);
  }
}

export async function waitForClaimApproval(details: Details, options: {
  owner: string | null;
  visit?: string;
  signal?: AbortSignal;
  onPending?: (approval: ClaimApproval) => void;
}) {
  const {owner, visit, signal, onPending} = options;
  if (signal?.aborted) throw new ClaimApprovalStopped("declined");
  const approval = {...details, id:randomUUID(), expiresAt:Date.now()+lifetime};
  const result = await new Promise<Result>((resolve) => {
    const cancel = () => finish("declined");
    const timer = setTimeout(() => finish("expired"), lifetime);
    const finish = (result: Result) => {
      pending.delete(approval.id);
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      resolve(result);
    };
    pending.set(approval.id,{approval,owner,visit,finish});
    signal?.addEventListener("abort",cancel,{once:true});
    onPending?.(approval);
  });
  if (result !== "approved") throw new ClaimApprovalStopped(result);
}

export function visitClaimApprovals(visit: string) {
  const owner = accountId();
  return [...pending.values()]
    .filter(item => item.owner===owner && item.visit===visit)
    .map(item => item.approval);
}

export function decideClaimApproval(body: unknown, owner: string | null, source: "visit" | "demo") {
  const parsed = decision.safeParse(body);
  if (!parsed.success) return false;
  const entry = pending.get(parsed.data.id);
  if (!entry || entry.owner!==owner || Boolean(entry.visit)!==(source==="visit")) return false;
  if (entry.approval.expiresAt<=Date.now()) {
    entry.finish("expired");
    return false;
  }
  entry.finish(parsed.data.approve ? "approved" : "declined");
  return true;
}
