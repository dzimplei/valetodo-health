import { discardEmailCode, startEmailCode } from "./auth";

const key=process.env.VALETODO_RESEND_API_KEY;
const sender=process.env.VALETODO_RESEND_FROM;
const senderAddress=sender?.match(/<([^<>]+)>\s*$/)?.[1] ?? sender;
export const emailSignInReady=Boolean(key && sender);
const expiry="This code expires in 10 minutes.";
const unsolicited="If you didn’t request this code, you can ignore this email.";

function codeEmail(code:string) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Your Salus sign-in code</title></head>
<body style="margin:0;background:#efefef;color:#1b1b1b;font-family:system-ui,-apple-system,'Segoe UI',sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#efefef">
  <tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #dedede;border-radius:16px">
      <tr><td align="left" style="padding:28px">
        <p style="margin:0 0 22px;color:#00463d;font-size:21px;font-weight:700">Salus</p>
        <h1 style="margin:0 0 12px;font-size:26px;line-height:1.2">Your sign-in code</h1>
        <p style="margin:0 0 18px;font-size:16px;line-height:1.5">Enter this code to sign in to Salus.</p>
        <p dir="ltr" style="display:inline-block;margin:0 0 18px;padding:12px 18px;background:#e7f3f0;color:#00463d;border-radius:10px;font-size:30px;font-weight:700;line-height:1.2;letter-spacing:4px">${code}</p>
        <p style="margin:0 0 18px;font-size:16px;line-height:1.5">${expiry}</p>
        <p style="margin:0;border-top:1px solid #dedede;padding-top:16px;color:#474747;font-size:14px;line-height:1.5">${unsolicited}</p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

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
      from:`Salus <${senderAddress}>`,
      to:[email],
      subject:"Your Salus sign-in code",
      text:`Your Salus sign-in code is ${code}. ${expiry} ${unsolicited}`,
      html:codeEmail(code),
    }),
  });
  if (!response.ok) throw new Error("Resend delivery failed");
}
