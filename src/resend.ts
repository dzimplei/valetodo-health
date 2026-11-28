import { discardEmailCode, startEmailCode } from "./auth";

const key=process.env.VALETODO_RESEND_API_KEY;
const sender=process.env.VALETODO_RESEND_FROM;
export const emailSignInReady=Boolean(key && sender);

export async function requestEmailCode(email:string) {
  const {challenge,code,limited}=startEmailCode(email);
  if (limited && process.env.VALETODO_PUBLIC_SIGNUP==="1") return {limited:true as const};
  if (code) {
    try { await sendCode(email,code,challenge); }
    catch {
      discardEmailCode(challenge);
      console.error("Salus sign-in email delivery failed");
      return {unavailable:true as const};
    }
  }
  return {challenge};
}

async function sendCode(email:string,code:string,challenge:string) {
  const response=await fetch("https://api.resend.com/emails",{
    method:"POST",
    redirect:"error",
    signal:AbortSignal.timeout(10_000),
    headers:{
      Authorization:"Bearer "+key,
      "Content-Type":"application/json",
      "Idempotency-Key":"valetodo-code/"+challenge,
      "User-Agent":"Valetodo/1.0",
    },
    body:JSON.stringify({
      from:sender,
      to:[email],
      subject:"Your Salus sign-in code",
      text:"Your sign-in code is "+code+". It expires in 10 minutes. If you did not request this code, you can ignore this email.",
    }),
  });
  if (!response.ok) throw new Error("Resend delivery failed");
}
