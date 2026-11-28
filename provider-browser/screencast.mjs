const maxImage=1_700_000;
const heartbeat=Buffer.from(": keep-alive\n\n");

function packet(image,metadata) {
  if (!image.length || image.length>maxImage) return null;
  return Buffer.from("data: "+JSON.stringify({...metadata,image:image.toString("base64")})+"\n\n");
}

export function createScreencast({getPage,getContext,canShow,metadata,initialFrame}) {
  const clients=new Map();
  let target;
  let capture;
  let task=Promise.resolve();
  let timer;
  let settleTimer;
  let lastSent=0;
  let latest;
  let motion;
  let pending;

  function offer(client, frame) {
    if (!client.destroyed && !client.writableNeedDrain) client.write(frame);
  }
  function offerLatest(client) {
    if (!latest || latest===clients.get(client) || client.destroyed || client.writableNeedDrain ||
        target!==getPage() || !canShow(target)) return;
    clients.set(client,latest);
    client.write(latest);
  }
  function publish(image, info) {
    const frame=packet(image,info);
    if (!frame) return;
    latest=frame;
    lastSent=Date.now();
    for (const client of clients.keys()) offerLatest(client);
  }
  function flush() {
    timer=undefined;
    const next=pending;
    pending=undefined;
    if (!next || next.page!==getPage() || !canShow(next.page)) return;
    publish(Buffer.from(next.data,"base64"),metadata(next.page,"image/jpeg"));
  }
  async function publishStill(current,page,expectedMotion) {
    const {image,type}=await initialFrame(page);
    if (current===capture && page===getPage() && motion===expectedMotion && clients.size && canShow(page)) {
      publish(image,metadata(page,type));
    }
  }
  function reconcile() {
    task=task.then(async()=>{
      const next=clients.size ? getPage() : undefined;
      if (next===target) return;
      target=next;
      latest=undefined;
      motion=undefined;
      pending=undefined;
      clearTimeout(timer);
      clearTimeout(settleTimer);
      timer=undefined;
      if (capture) {
        await capture.send("Page.stopScreencast").catch(()=>{});
        await capture.detach().catch(()=>{});
      }
      capture=undefined;
      if (!next || next.isClosed()) return;
      const current=await getContext().newCDPSession(next);
      capture=current;
      current.on("Page.screencastFrame",({data,sessionId})=>{
        void current.send("Page.screencastFrameAck",{sessionId}).catch(()=>{});
        if (current!==capture || next!==getPage() || !clients.size || !canShow(next) || data.length>2_270_000 || data===motion) return;
        motion=data;
        pending={data,page:next};
        timer??=setTimeout(flush,Math.max(0,70-(Date.now()-lastSent)));
        clearTimeout(settleTimer);
        // CDP sends CSS-sized motion frames. Restore device-pixel detail when the page settles.
        settleTimer=setTimeout(()=>void publishStill(current,next,data).catch(()=>{}),240);
      });
      await current.send("Page.startScreencast",{format:"jpeg",quality:94,maxWidth:2560,maxHeight:1600,everyNthFrame:1});
      if (!motion) void publishStill(current,next,undefined).catch(()=>{});
    }).catch(()=>{
      target=undefined;
      for (const client of clients) client.end();
    });
  }
  const heartbeatTimer=setInterval(()=>{
    for (const client of clients.keys()) offer(client,heartbeat);
  },10_000);
  heartbeatTimer.unref();

  function attach(res) {
    if (clients.size>=3) {
      res.writeHead(429);
      return res.end();
    }
    res.writeHead(200,{"Content-Type":"text/event-stream","Cache-Control":"private, no-store, no-transform","X-Accel-Buffering":"no"});
    res.flushHeaders();
    clients.set(res,undefined);
    res.on("drain",()=>offerLatest(res));
    res.once("close",()=>{
      clients.delete(res);
      reconcile();
    });
    offerLatest(res);
    reconcile();
  }
  return {attach,pageChanged:reconcile};
}
