export const providers=Object.freeze({
  demo: { url:"about:blank", domains:[] },
  "demo-revenue": { url:"about:blank", domains:[] },
  revenue: {
    url:"https://www.ros.ie/myaccount-web/sign_in.html?execution=e1s1&lang=en",
    domains:["ros.ie","revenue.ie","mygovid.ie","publicservicescard.ie"],
  },
  vhi: {
    url:"https://app.vhi.ie/myvhi/login?app_type=myvhi",
    domains:["vhi.ie"],
  },
  laya: {
    url:"https://www.layahealthcare.ie/memberlogin/",
    domains:["layahealthcare.ie","layahealthandwellbeing.ie"],
  },
  "irish-life-health": {
    url:"https://www.irishlifehealth.ie/login",
    domains:["irishlifehealth.ie","irishlife.ie"],
    signInAssets:["app.launchdarkly.com","clientstream.launchdarkly.com","azafprdstaoil001.blob.core.windows.net"],
  },
});
const supportingHosts=new Set(["challenges.cloudflare.com","www.google.com","www.gstatic.com","www.recaptcha.net"]);
export const allowsHost=(provider,host)=>provider.domains.some(domain=>host===domain || host.endsWith("."+domain));
export const allowsNetwork=(provider,host)=>provider.domains.length>0 &&
  (allowsHost(provider,host) || supportingHosts.has(host) || provider.signInAssets?.includes(host));
