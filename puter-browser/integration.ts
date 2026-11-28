import { getDomain } from "tldts";

const parentOrigin = import.meta.env.VITE_SALUS_PARENT_ORIGIN;
export type Cookie = {
  domain: string; path: string; name: string; value: string; expires?: number;
  hostOnly?: boolean; secure?: boolean; httpOnly?: boolean; sameSite?: string; partitioned?: boolean;
};
export type PortalConfig = { start: string; relay: string; namespace: string; cookies: Cookie[] };
export const portal = await new Promise<PortalConfig>((resolve, reject) => {
  if (!parentOrigin || window.parent === window) {
    reject(new Error("Open this browser from Salus Health."));
    return;
  }
  const limit = setTimeout(() => {
    window.removeEventListener("message", receive);
    reject(new Error("The Salus connection expired. Reopen the portal."));
  }, 15000);
  function receive(event: MessageEvent) {
    if (event.source !== window.parent || event.origin !== parentOrigin || event.data?.type !== "salus:open") return;
    const config = event.data.config as PortalConfig;
    if (!config || !/^[a-f0-9]{16}$/.test(config.namespace) || !Array.isArray(config.cookies)) return;
    const relay = new URL(config.relay);
    const expected = new URL(parentOrigin);
    if (relay.origin !== (expected.protocol === "https:" ? "wss:" : "ws:") + "//" + expected.host ||
        !/^\/inbox\/puter\/relay\/[a-f0-9]{64}\/$/.test(relay.pathname)) return;
    clearTimeout(limit);
    window.removeEventListener("message", receive);
    resolve(config);
  }
  window.addEventListener("message", receive);
  window.parent.postMessage({ type: "salus:ready" }, parentOrigin);
});

export function registerPortalSession(getCookies: () => string) {
  window.parent.postMessage({ type: "salus:loaded" }, parentOrigin);
  window.addEventListener("message", event => {
    if (event.source !== window.parent || event.origin !== parentOrigin || event.data?.type !== "salus:snapshot") return;
    if (typeof event.data.request !== "string") return;
    const cookies = Object.values(JSON.parse(getCookies()) as Record<string, Cookie>);
    window.parent.postMessage({ type: "salus:cookies", request: event.data.request, cookies }, parentOrigin);
  });
}

export function restrictCookieDomains(jar: {setCookies: (header: string, url: URL) => void}) {
  const apply = jar.setCookies.bind(jar);
  jar.setCookies = (header, url) => {
    const host = url.hostname.toLowerCase();
    for (const cookie of header.split(/,(?=\s*[^=;,\s]+=)/)) {
      const values = [...cookie.matchAll(/;\s*domain\s*=\s*([^;]*)/gi)];
      if (values.length>1) continue;
      const domain = values[0]?.[1].trim().toLowerCase().replace(/^\./, "");
      if (values.length && (!domain || !getDomain(domain) || (host!==domain && !host.endsWith("."+domain)))) continue;
      apply(cookie,url);
    }
  };
}
