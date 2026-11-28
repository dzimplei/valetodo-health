const maxEvent=2_268_000;
const formatAllowed=type=>type==="image/png" || type==="image/jpeg";
const wait=(milliseconds,signal)=>new Promise(resolve=>{
  if (signal.aborted) return resolve();
  const done=()=>{
    clearTimeout(timer);
    signal.removeEventListener("abort",done);
    resolve();
  };
  const timer=setTimeout(done,milliseconds);
  signal.addEventListener("abort",done,{once:true});
});

export async function readPortalFrames(stream,deliver) {
  const reader=stream.getReader();
  const decoder=new TextDecoder();
  let pending="";
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) {
        if (pending) throw new Error("Incomplete browser frame");
        return;
      }
      pending+=decoder.decode(value,{stream:true});
      let offset=0;
      for (let end=pending.indexOf("\n\n");end!==-1;end=pending.indexOf("\n\n",offset)) {
        if (end-offset>maxEvent) throw new Error("Invalid browser frame size");
        if (pending.startsWith("data: ",offset)) {
          const {image,type,host,cursor}=JSON.parse(pending.slice(offset+6,end));
          if (typeof image!=="string" || !image || !formatAllowed(type)) throw new Error("Invalid browser frame format");
          let pixels;
          if (Uint8Array.fromBase64) pixels=Uint8Array.fromBase64(image);
          else {
            const binary=atob(image);
            pixels=new Uint8Array(binary.length);
            for (let i=0;i<binary.length;i++) pixels[i]=binary.charCodeAt(i);
          }
          deliver(new Blob([pixels],{type}),{host,cursor});
        }
        offset=end+2;
      }
      pending=pending.slice(offset);
      if (pending.length>maxEvent) throw new Error("Invalid browser frame size");
    }
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

export function watchPortal(provider,{onFrame,onClosed=()=>{},onUnavailable=()=>{},waitForOpen=false,activityVisit}) {
  const base="/inbox/private-browser";
  const params=new URLSearchParams({provider});
  if (activityVisit) params.set("activityVisit",activityVisit);
  const query="?"+params;
  let controller;
  let shown=false;
  let closed=false;
  function isClosed(status) { return status===401 || status===403 || status===409 && (!waitForOpen || shown); }
  function frame(image,meta,mode,signal) {
    if (signal.aborted) return;
    shown=true;
    onFrame(image,{host:meta.host??"",cursor:meta.cursor??"",mode});
  }
  async function live(signal) {
    const connection=new AbortController();
    const relayAbort=()=>connection.abort();
    const timeout=setTimeout(relayAbort,4500);
    signal.addEventListener("abort",relayAbort,{once:true});
    try {
      const response=await fetch(base+"/stream"+query,{signal:connection.signal,cache:"no-store"});
      if (response.ok && response.headers.get("Content-Type")?.split(";",1)[0]==="text/event-stream" && response.body?.getReader) {
        await readPortalFrames(response.body,(image,meta)=>{
          clearTimeout(timeout);
          frame(image,meta,"live",signal);
        });
      } else {
        await response.body?.cancel().catch(()=>{});
      }
      return response.status;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort",relayAbort);
      connection.abort();
    }
  }
  async function snapshot(signal) {
    const response=await fetch(base+"/frame"+query,{signal,cache:"no-store"});
    if (response.ok && formatAllowed(response.headers.get("Content-Type"))) {
      frame(await response.blob(),{host:response.headers.get("X-Valetodo-Portal"),cursor:response.headers.get("X-Valetodo-Cursor")},"snapshot",signal);
    } else {
      await response.body?.cancel().catch(()=>{});
    }
    return response.status;
  }
  async function run(signal) {
    while (!signal.aborted) {
      const code=await live(signal).catch(()=>503);
      if (signal.aborted) return;
      if (isClosed(code)) { closed=true; onClosed(); return; }
      for (let attempt=0; attempt<8 && !signal.aborted; attempt++) {
        const status=await snapshot(signal).catch(()=>503);
        if (signal.aborted) return;
        if (isClosed(status)) { closed=true; onClosed(); return; }
        if (status===503 || status===429) onUnavailable();
        await wait(650,signal);
      }
    }
  }
  function visibility() {
    if (document.hidden) { controller?.abort(); controller=undefined; }
    else if (!controller && !closed) {
      controller=new AbortController();
      void run(controller.signal);
    }
  }
  document.addEventListener("visibilitychange",visibility);
  visibility();
  return ()=>{
    closed=true;
    controller?.abort();
    document.removeEventListener("visibilitychange",visibility);
  };
}
