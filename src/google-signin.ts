import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { normalizeEmail, secret, signInWithGoogle } from "./auth";
import { publicOrigin } from "./origin";
import { privacyVersion } from "./privacy";
import { getOrCreateSecret } from "./storage";

const cookieName="__Host-salus-google";
const cookieFlags="; Path=/; Secure; HttpOnly; SameSite=Lax";
const callback=publicOrigin+"/inbox/signin/google/callback";
const client=process.env.VALETODO_GOOGLE_CLIENT_ID;
const clientSecret=process.env.VALETODO_GOOGLE_CLIENT_SECRET;
const signingKey=getOrCreateSecret("google-signin.key",32);
const jwks=createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"),{timeoutDuration:5000});
const signedState=(value:string)=>createHmac("sha256",signingKey).update(value).digest("base64url");
const signInDestinations = new Set(["claim-demo", "history", "notifications", "insurance"]);
export const googleSignInReady=Boolean(client && clientSecret && process.env.VALETODO_GOOGLE_SIGNIN==="1");
export const clearGoogleSignIn=cookieName+"="+cookieFlags+"; Max-Age=0";

type SignInProblem = "restart" | "cancelled" | "email-code" | "external-email" | "retry";
function rejected(problem:SignInProblem, reason?:string) {
  if (reason) console.warn("Google sign-in rejected:",reason);
  return {problem} as const;
}

export function startGoogleSignIn(consent:unknown,next:unknown) {
  if (!googleSignInReady || consent !== privacyVersion) return null;
  const state=secret(), nonce=secret(), verifier=secret();
  const afterSignIn=typeof next==="string" && signInDestinations.has(next) ? next : undefined;
  const payload=Buffer.from(JSON.stringify({state,nonce,verifier,expires:Date.now()+600_000,consent,afterSignIn})).toString("base64url");
  const parameters=new URLSearchParams({client_id:client!, redirect_uri:callback,response_type:"code",
    scope:"openid email",state,nonce,code_challenge:createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method:"S256",prompt:"select_account"});
  return {target:"https://accounts.google.com/o/oauth2/v2/auth?"+parameters,
    cookie:cookieName+"="+payload+"."+signedState(payload)+cookieFlags+"; Max-Age=600"};
}

export async function finishGoogleSignIn(request:Request) {
  if (!googleSignInReady) return rejected("retry");
  const cookie=request.headers.get("cookie")?.split(";").map(value=>value.trim())
    .find(value=>value.startsWith(cookieName+"="))?.slice(cookieName.length+1);
  const [payload,signature]=cookie?.split(".")??[];
  if (!payload || payload.length>2048 || !signature || !/^[\w-]{43}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature),Buffer.from(signedState(payload)))) return rejected("restart");
  const {state,nonce,verifier,expires,consent,afterSignIn}=JSON.parse(Buffer.from(payload,"base64url").toString("utf8"));
  const args=new URL(request.url).searchParams;
  const code=args.get("code");
  if (expires<Date.now() || state!==args.get("state")) return rejected("restart");
  if (args.get("error")==="access_denied") return rejected("cancelled");
  if (!code || code.length>2048) return rejected("retry","missing authorization code");
  const response=await fetch("https://oauth2.googleapis.com/token",{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(8000),
    body:new URLSearchParams({client_id:client!,client_secret:clientSecret!,redirect_uri:callback,
      code,code_verifier:verifier,grant_type:"authorization_code"}),
  }).catch(()=>null);
  if (!response?.ok) return rejected("retry",response ? `token exchange HTTP ${response.status}` : "token exchange unavailable");
  const {id_token}=await response.json();
  if (typeof id_token!=="string") return rejected("retry","missing identity token");
  const verified=await jwtVerify(id_token,jwks,{
    issuer:["https://accounts.google.com","accounts.google.com"], audience:client,
    algorithms:["RS256"], maxTokenAge:"10m", requiredClaims:["exp","iat","sub","nonce"],
  }).catch(()=>null);
  if (!verified) return rejected("retry","identity token validation failed");
  const {payload:identity}=verified;
  const email=normalizeEmail(identity.email);
  if (!identity.sub || identity.nonce!==nonce || (identity.azp!==undefined && identity.azp!==client)) {
    return rejected("retry","identity token claims do not match the sign-in request");
  }
  if (!email || identity.email_verified!==true) return rejected("email-code","email is missing or unverified");
  const hostedDomain=typeof identity.hd==="string" && identity.hd.length>0;
  if (!email.endsWith("@gmail.com") && !hostedDomain) return rejected("external-email","email is hosted outside Google");
  const account=signInWithGoogle(identity.sub,email,consent);
  return account ? {account,afterSignIn:typeof afterSignIn==="string" && signInDestinations.has(afterSignIn) ? afterSignIn : undefined} : rejected("email-code","account could not be linked");
}
