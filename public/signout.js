const form=document.querySelector("#logout");
form?.addEventListener("submit",async event=>{
  event.preventDefault();
  try {
    const worker=await navigator.serviceWorker?.getRegistration("/inbox/");
    const device=await worker?.pushManager.getSubscription();
    if (device) {
      const response=await fetch("/inbox/connections/data",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({type:"push-unsubscribe",endpoint:device.endpoint}),signal:AbortSignal.timeout(2500)});
      if (response.ok) await device.unsubscribe();
    }
  } catch {}
  form.submit();
});
