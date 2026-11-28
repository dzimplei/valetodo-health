import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { getOrCreateSecret, statePath } from "./storage";
import { privacyVersion } from "./privacy";

const db = new DatabaseSync(join(statePath,"control.sqlite"));
db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, email TEXT UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL, admin INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invites (digest TEXT PRIMARY KEY, email TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS grants (digest TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, scope TEXT NOT NULL, UNIQUE(account,scope));
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS privacy_consent (account TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, version TEXT NOT NULL, accepted INTEGER NOT NULL);`);
db.exec("CREATE TABLE IF NOT EXISTS privacy_consent_history (account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, version TEXT NOT NULL, accepted INTEGER NOT NULL, PRIMARY KEY(account,version)); INSERT OR IGNORE INTO privacy_consent_history SELECT account,version,accepted FROM privacy_consent");
db.exec("CREATE TABLE IF NOT EXISTS billing_routes (id TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE)");
db.exec("CREATE TABLE IF NOT EXISTS email_codes (id TEXT PRIMARY KEY, email TEXT NOT NULL, proof TEXT NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)");
db.exec("CREATE TABLE IF NOT EXISTS email_code_limits (id TEXT PRIMARY KEY, last_sent INTEGER NOT NULL, window_end INTEGER NOT NULL, count INTEGER NOT NULL)");
db.exec("CREATE TABLE IF NOT EXISTS google_identities (subject TEXT PRIMARY KEY, account TEXT NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE)");
const legacyPassword = join(statePath,"password.json");
if (!db.prepare("SELECT id FROM accounts WHERE id = 'owner'").get() && existsSync(legacyPassword)) {
  const old = JSON.parse(readFileSync(legacyPassword,"utf8"));
  db.prepare("INSERT INTO accounts VALUES ('owner',NULL,?,?,1)").run(old.salt,old.hash);
}
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const secret = () => randomBytes(32).toString("hex");
const loginKey = getOrCreateSecret("auth-code.key",32);
const codeLifetime = 10 * 60_000;
const codeProof = (value: string) => createHmac("sha256",loginKey).update(value).digest("hex");
const duration = 30 * 24 * 3600;
const cookie = "__Host-valetodo";
export type Account = {id:string;email:string|null;admin:number};
const find = db.prepare("SELECT id,email,admin FROM accounts WHERE email = ?");
const owner = db.prepare("SELECT id,email,admin FROM accounts WHERE id = 'owner'");
export const normalizeEmail = (email: unknown) => {
  if (typeof email !== "string") return null;
  const value = email.trim().toLowerCase();
  return value.length <= 254 && /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(value) ? value : null;
};
const secureCompare = (a: string,b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a),Buffer.from(b));
const findCookie = (request: Request) => request.headers.get("Cookie")?.split(";").map(s=>s.trim()).find(s=>s.startsWith(cookie+"="))?.slice(cookie.length+1);
export function signedIn(request:Request): Account | null {
  const token=findCookie(request);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  return (db.prepare("SELECT a.id,a.email,a.admin FROM sessions s JOIN accounts a ON a.id=s.account WHERE s.digest=? AND s.expires>?").get(digest(token),Date.now()) as Account | undefined) ?? null;
}
export const listAccounts = () => (db.prepare("SELECT id,email,admin FROM accounts").all() as Account[]);
export function registerCheckout(id:string,account:string) {
  db.prepare("INSERT OR IGNORE INTO billing_routes VALUES (?,?)").run(id,account);
}
export function checkoutAccount(id:string) {
  return (db.prepare("SELECT account FROM billing_routes WHERE id=?").get(id) as {account:string}|undefined)?.account;
}
export function createInvite(email:unknown) {
  const address=normalizeEmail(email);
  if (!address || find.get(address)) return null;
  const token=secret();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM invites WHERE email=? OR expires<=?").run(address,Date.now());
    db.prepare("INSERT INTO invites VALUES (?,?,?)").run(digest(token),address,Date.now()+24*3600_000);
    db.exec("COMMIT");
  } catch(error) { db.exec("ROLLBACK"); throw error; }
  return true;
}

function eligibleAddress(email:string,now:number) {
  const existing=find.get(email) as Account|undefined;
  if (existing) return existing;
  const previous=owner.get() as Account|undefined;
  if (!previous?.email && email===normalizeEmail(process.env.VALETODO_OWNER_EMAIL)) return {id:"owner",email,admin:1};
  if (process.env.VALETODO_PUBLIC_SIGNUP==="1") return {id:randomUUID(),email,admin:0};
  return db.prepare("SELECT 1 FROM invites WHERE email=? AND expires>?").get(email,now)
    ? {id:randomUUID(),email,admin:0} : null;
}

export function startEmailCode(address:string) {
  const challenge=secret();
  const id=digest(challenge);
  const now=Date.now();
  db.prepare("DELETE FROM email_codes WHERE expires<=?").run(now);
  db.prepare("DELETE FROM email_code_limits WHERE window_end<=?").run(now);
  if (!eligibleAddress(address,now)) return {challenge};
  const addressKey=codeProof("limit\0"+address);
  const limit=db.prepare("SELECT last_sent,count FROM email_code_limits WHERE id=?").get(addressKey) as {last_sent:number;count:number}|undefined;
  if (limit && (limit.last_sent>now-60_000 || limit.count>=4)) return {challenge,limited:true};
  const code=randomInt(1_000_000).toString().padStart(6,"0");
  db.prepare("INSERT INTO email_code_limits VALUES (?,?,?,1) ON CONFLICT(id) DO UPDATE SET last_sent=excluded.last_sent,count=count+1")
    .run(addressKey,now,now+15*60_000);
  db.prepare("INSERT INTO email_codes (id,email,proof,expires) VALUES (?,?,?,?)")
    .run(id,address,codeProof(id+"\0"+code),now+codeLifetime);
  return {challenge,code};
}

export function discardEmailCode(challenge:string) {
  db.prepare("DELETE FROM email_codes WHERE id=?").run(digest(challenge));
}

function acceptPrivacy(account:Account, consent:unknown, now:number) {
  if (db.prepare("SELECT 1 FROM privacy_consent WHERE account=? AND version=?").get(account.id,privacyVersion)) return true;
  if (consent!==privacyVersion || !account.email) return false;
  if (!find.get(account.email)) {
    db.prepare("INSERT INTO accounts VALUES (?,?,'','',?) ON CONFLICT(id) DO UPDATE SET email=excluded.email")
      .run(account.id,account.email,account.admin);
  }
  db.prepare("INSERT INTO privacy_consent VALUES (?,?,?) ON CONFLICT(account) DO UPDATE SET version=excluded.version,accepted=excluded.accepted")
    .run(account.id,privacyVersion,now);
  db.prepare("INSERT OR IGNORE INTO privacy_consent_history VALUES (?,?,?)").run(account.id,privacyVersion,now);
  return true;
}

export function signInWithGoogle(subject:string,email:string,consent:string) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const account=eligibleAddress(email,Date.now());
    const identity=db.prepare("SELECT subject,account FROM google_identities WHERE subject=? OR account=?").all(subject,account?.id ?? "");
    if (!account || identity.some(item=>item.subject!==subject || item.account!==account.id) || !acceptPrivacy(account,consent,Date.now())) {
      db.exec("ROLLBACK");
      return null;
    }
    if (!identity.length) db.prepare("INSERT INTO google_identities VALUES (?,?)").run(subject,account.id);
    db.prepare("DELETE FROM invites WHERE email=?").run(email);
    db.exec("COMMIT");
    return account;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

export function verifyEmailCode(challenge:unknown,code:unknown,consent:unknown) {
  if (typeof challenge!=="string" || !/^[a-f0-9]{64}$/.test(challenge) || typeof code!=="string" || !/^\d{6}$/.test(code)) return null;
  const now=Date.now();
  const id=digest(challenge);
  db.exec("BEGIN IMMEDIATE");
  try {
    const entry=db.prepare("SELECT email,proof FROM email_codes WHERE id=? AND expires>? AND attempts<5").get(id,now) as {email:string;proof:string}|undefined;
    if (!entry || !secureCompare(codeProof(id+"\0"+code),entry.proof)) {
      if (entry) db.prepare("UPDATE email_codes SET attempts=attempts+1 WHERE id=?").run(id);
      db.exec("COMMIT");
      return null;
    }
    const account=eligibleAddress(entry.email,now);
    if (!account) {
      db.prepare("DELETE FROM email_codes WHERE id=?").run(id);
      db.exec("COMMIT");
      return null;
    }
    if (!acceptPrivacy(account,consent,now)) {
      db.exec("COMMIT");
      return {consentRequired:true as const};
    }
    db.prepare("DELETE FROM invites WHERE email=?").run(entry.email);
    db.prepare("DELETE FROM email_codes WHERE email=?").run(entry.email);
    db.exec("COMMIT");
    return {account};
  } catch(error) { db.exec("ROLLBACK"); throw error; }
}
export function sessionCookie(account:Account) {
  const token=secret();
  db.prepare("DELETE FROM sessions WHERE expires<=?").run(Date.now());
  db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(digest(token),account.id,Date.now()+duration*1000);
  return `${cookie}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${duration}`;
}
export function signOut(request:Request) {
  const token=findCookie(request);
  if (token) db.prepare("DELETE FROM sessions WHERE digest=?").run(digest(token));
  return `${cookie}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;
}
export const scopes=["wallet","appointments","photos"] as const;
export type Scope=typeof scopes[number];
export function issueGrant(account:string,scope:Scope) {
  const token=secret();
  db.prepare("INSERT INTO grants VALUES (?,?,?) ON CONFLICT(account,scope) DO UPDATE SET digest=excluded.digest").run(digest(token),account,scope);
  return token;
}
export function revokeGrant(account:string,scope:Scope) { db.prepare("DELETE FROM grants WHERE account=? AND scope=?").run(account,scope); }
export function grantExists(account:string,scope:Scope) { return Boolean(db.prepare("SELECT 1 FROM grants WHERE account=? AND scope=?").get(account,scope)); }
export function accessGrant(request:Request) {
  const token=request.headers.get("authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  if (!token) return null;
  return (db.prepare("SELECT account,scope FROM grants WHERE digest=?").get(digest(token)) as {account:string;scope:Scope}|undefined) ?? null;
}
db.exec("CREATE TABLE IF NOT EXISTS devices (digest TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE)");
export function claimPushDevice(hash:string,account:string) {
  db.prepare("INSERT OR IGNORE INTO devices VALUES (?,?)").run(hash,account);
  return Boolean(db.prepare("SELECT 1 FROM devices WHERE digest=? AND account=?").get(hash,account));
}
export function releasePushDevice(hash:string,account:string) {
  db.prepare("DELETE FROM devices WHERE digest=? AND account=?").run(hash,account);
}
