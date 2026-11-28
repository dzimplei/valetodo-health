from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from time import time
from urllib.request import urlopen
import hmac
import json
import os
import re
from uuid import uuid4
from datetime import datetime, timezone
import socket
import subprocess
import time as clock

root = Path(__file__).resolve().parents[1]
privacy_version = re.search(r'privacyVersion = "([^"]+)"', (root / "src/privacy.ts").read_text())[1]
secret = "whsec_synthetic_test"
mock = r'''
import { readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
const file = process.env.STRIPE_FIXTURE;
const store = () => existsSync(file) ? JSON.parse(readFileSync(file,"utf8")) : {sessions:{},created:0};
const save = state => writeFileSync(file,JSON.stringify(state),{mode:0o600});
globalThis.fetch = (url,options) => {
  if (String(url)==="https://api.resend.com/emails") {
    appendFileSync(process.env.VALETODO_TEST_MAIL,options.body+"\n",{mode:0o600});
    return Promise.resolve(Response.json({id:"test-email"}));
  }
  if (!String(url).startsWith("https://api.stripe.com/v1/")) throw new Error("Unexpected outbound fetch in the smoke test");
  const current=store();
  const path=new URL(url).pathname;
  const answer=(body,status=200)=>Promise.resolve(Response.json(body,{status}));
  if (path==="/v1/checkout/sessions" && options.method==="POST") {
    const ref=options.body.get("client_reference_id");
    const existing=Object.values(current.sessions).find(record=>record.client_reference_id===ref);
    if (existing) return answer(existing);
    if (options.headers["Idempotency-Key"]!=="valetodo-fee-"+ref) return answer({error:{}},400);
    const id="cs_test_fixture"+(++current.created);
    const session={
      id,object:"checkout.session",status:"open",payment_status:"unpaid",livemode:false,
      mode:"payment",currency:"eur",client_reference_id:ref,
      amount_total:Number(options.body.get("line_items[0][price_data][unit_amount]")),
      url:"https://checkout.stripe.com/c/pay/"+id,
    };
    current.sessions[id]=session;
    current.lastPayload=Object.fromEntries(options.body);
    save(current);
    return answer(session);
  }
  const id=path.split("/")[4];
  const session=current.sessions[id];
  if (!session) return answer({error:{}},404);
  if (path.endsWith("/expire")) {
    if (session.status!=="open") return answer({error:{}},400);
    session.status="expired";
    save(current);
  }
  return answer(session);
};
'''

with TemporaryDirectory(prefix="valetodo-stripe-test-") as temp:
    temp = Path(temp)
    with socket.socket() as port_socket:
        port_socket.bind(("127.0.0.1", 0))
        port = port_socket.getsockname()[1]
    preload = temp / "mock.mjs"
    preload.write_text(mock)
    fixture = temp / "stripe.json"
    env = {
        **{key: value for key, value in os.environ.items() if not key.startswith("VALETODO_") and key != "NODE_OPTIONS"},
        "PORT": str(port), "STATE_DIRECTORY": str(temp),
        "VALETODO_ORIGIN": f"http://127.0.0.1:{port}",
        "VALETODO_TEST_MAIL":str(temp / "mail.jsonl"), "STRIPE_FIXTURE":str(fixture),
        "VALETODO_OWNER_EMAIL":"owner@example.test",
        "VALETODO_RESEND_API_KEY":"synthetic-test","VALETODO_RESEND_FROM":"Valetodo <login@example.test>",
        "VALETODO_STRIPE_KEY":"rk_test_synthetic","VALETODO_STRIPE_WEBHOOK_SECRET":secret,
    }
    log = temp / "server.log"
    with log.open("w+") as output:
        process = subprocess.Popen(["node", "--import", str(preload), "server.mjs"], cwd=root, env=env, stdout=output, stderr=output)
        try:
            for _ in range(20):
                try:
                    with urlopen(f"http://127.0.0.1:{port}/inbox/healthz", timeout=1) as response:
                        if response.status == 200:
                            break
                except OSError:
                    clock.sleep(.1)
            else:
                raise RuntimeError("Test server did not start")
            connections="/inbox/connections/data"
            api="/inbox/api"

            def call(path, body=None, cookie=None, expected=200, token=None):
                headers={}
                if isinstance(body,dict):
                    headers["Content-Type"]="application/json"
                    body=json.dumps(body).encode()
                if cookie:
                    headers["Cookie"]=cookie
                if token:
                    headers["Authorization"]="Bearer "+token
                if isinstance(body,bytes) and path.endswith("action=attach"):
                    headers["Content-Type"]="multipart/form-data; boundary=sample"
                connection=HTTPConnection("127.0.0.1",port,timeout=6)
                try:
                    connection.request("POST" if body is not None else "GET",path,body,headers)
                    response=connection.getresponse()
                    raw=response.read()
                    assert response.status==expected,(path,response.status,raw[:160])
                    return json.loads(raw),response.getheader("Set-Cookie")
                finally:
                    connection.close()

            def signup(email):
                challenge=call("/inbox/signin/code",{"email":email},expected=202)[0]["challenge"]
                messages=list(map(json.loads,(temp/"mail.jsonl").read_text().splitlines()))
                delivered=next(message for message in messages if message["to"]==[email])
                code=re.search(r"\b\d{6}\b",delivered["text"])[0]
                _,cookie=call("/inbox/signin/verify",{"challenge":challenge,"code":code,"consent":privacy_version})
                session=cookie.split(";")[0]
                call(connections,{"type":"insurer","insurer":"vhi"},session)
                grant=call(connections,{"type":"apple-wallet"},session)[0]["token"]
                event={"provider":"Synthetic medical provider","source":"apple-wallet","externalId":str(uuid4()),"occurredAt":datetime.now(timezone.utc).isoformat(),"amount":12500}
                call(api+"?action=signal&test=1",event,token=grant)
                call(connections,{"type":"finish-setup"},session)
                return session,grant,event

            a,grant,event=signup("owner@example.test")
            call(connections,{"type":"invite","email":"second@example.test"},a)
            b,_,_=signup("second@example.test")
            case=call(api+"?action=signal",event,token=grant,expected=201)[0]["id"]
            attachment=(f'--sample\r\nContent-Disposition: form-data; name="visit"\r\n\r\n{case}\r\n'
                        '--sample\r\nContent-Disposition: form-data; name="file"; filename="sample.pdf"\r\n'
                        'Content-Type: application/pdf\r\n\r\n%PDF-1.4\nExample\r\n--sample--\r\n').encode()
            call(api+"?action=attach",attachment,a,expected=201)
            call(api+"?action=update",{"id":case,"status":"submitted","insurer":"vhi","reference":"TEST-ONLY"},a)
            call(api+"?action=update",{"id":case,"status":"reimbursement_pending","reimbursed":1500,"pendingAmount":2000},a)
            assert call(api,cookie=a)[0]["billing"]["due"]==0
            call(api+"?action=update",{"id":case,"status":"settled","reimbursed":3500},a)
            call(api+"?action=tax",{"id":case,"year":clock.gmtime().tm_year,"eligible":9000},a)
            call(api+"?action=checkout",{},expected=401)
            year = clock.gmtime().tm_year
            bill = lambda: call(api, cookie=a)[0]["billing"]
            assert bill()["insurer"] == 3500 and bill()["due"] == 175 and bill()["taxTotal"] == 0
            call(api+"?action=record-tax-relief",{"year":year,"amount":9001},a,expected=409)
            call(api+"?action=record-tax-relief",{"year":year,"amount":1800},a)
            assert bill()["taxTotal"] == 1800 and bill()["due"] == 265
            assert call(api,cookie=b)[0]["billing"]["due"] == 0
            call(api+"?action=checkout",{},b,expected=409)
            call(api+"?action=checkout",{},token=grant,expected=401)
            with ThreadPoolExecutor(max_workers=2) as pool:
                starts=list(pool.map(lambda _: call(api+"?action=checkout",{"amount":1},a)[0]["url"],range(2)))
            assert starts[0] == starts[1]
            state=json.loads(fixture.read_text())
            assert state["created"] == 1 and "amount" not in state["lastPayload"]
            assert state["lastPayload"]["line_items[0][price_data][unit_amount]"] == "265"
            assert all("Synthetic medical" not in part and "example.test" not in part for part in state["lastPayload"].values())
            call(api+"?action=record-tax-relief",{"year":year,"amount":1000},a,expected=409)
            call(api+"?action=cancel-checkout",{},a)
            assert bill()["pending"] is None and bill()["due"] == 265
            call(api+"?action=checkout",{},a)
            state=json.loads(fixture.read_text())
            assert state["created"] == 2
            second=state["sessions"]["cs_test_fixture2"]
            second["status"], second["payment_status"] = "complete", "paid"

            def webhook(session, valid=True):
                event=json.dumps({"id":"evt_test","livemode":False,"type":"checkout.session.completed","data":{"object":session}}).encode()
                stamp=str(int(time()))
                mac=hmac.new(secret.encode(),stamp.encode()+b"."+event,sha256).hexdigest() if valid else "0"*64
                connection=HTTPConnection("127.0.0.1",port,timeout=5)
                try:
                    connection.request("POST","/inbox/stripe/webhook",event,{"Stripe-Signature":f"t={stamp},v1={mac}"})
                    response=connection.getresponse()
                    response.read()
                    return response.status
                finally:
                    connection.close()

            assert webhook(second,False) == 400
            assert webhook({**second,"amount_total":264}) == 200
            assert bill()["due"] == 265
            assert webhook(second) == webhook(second) == 200
            assert bill()["due"] == 0 and bill()["paid"] == 265
            call(api+"?action=checkout",{},a,expected=409)
            call(api+"?action=record-tax-relief",{"year":year,"amount":1000},a,expected=409)
            call(api+"?action=record-tax-relief",{"year":year,"amount":2000},a)
            assert bill()["due"] == 10
            call(api+"?action=checkout",{},a,expected=409)
            print("Passed 5% fee calculations, confirmed tax relief only, minimum balance, duplicate-checkout suppression, cancellation and verified webhook reconciliation.")
        except BaseException:
            output.seek(0)
            print(output.read())
            raise
        finally:
            process.terminate()
            process.wait(timeout=5)
