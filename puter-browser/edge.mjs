const appOrigin = "https://salus.dzimplei.com";
const shell = "salus-browser.dzimplei.com";
const sandbox = /^slb-[a-f0-9]{16}-[a-z0-9]{1,8}-salus-frame\.dzimplei\.com$/;
const sandboxAsset = /^\/__salus_puter\/(?:controller\.html|sw\.js|controller\.sw\.js)$/;
const shellAsset = /^\/(?:index\.html|icon\.png|defaultfavicon\.png|source\.tar\.gz|LICENSE\.txt|assets\/[A-Za-z0-9_.-]+\.(?:js|css|wasm|png|svg))?$/;

export default {
  async fetch(request) {
    const {method} = request;
    const {hostname, pathname} = new URL(request.url);
    const allowed = hostname === shell ? shellAsset.test(pathname) :
      sandbox.test(hostname) && sandboxAsset.test(pathname);
    if (!allowed || (method !== "GET" && method !== "HEAD")) {
      return new Response(null, {status: 404, headers: {"Cache-Control": "no-store"}});
    }
    // Public build assets only. The authenticated relay stays on the Salus app.
    const source = await fetch(appOrigin + "/inbox/puter-assets/" + hostname + pathname, {
      method, redirect: "manual",
    });
    const type = source.headers.get("X-Salus-Puter-Type");
    if (!source.ok || !type) {
      return new Response(null, {
        status: source.status === 404 ? 404 : 502,
        headers: {"Cache-Control": "no-store"},
      });
    }
    const headers = new Headers({
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "Cache-Control": source.headers.get("Cache-Control") ?? "no-store",
    });
    const policy = source.headers.get("X-Salus-Puter-Policy");
    if (policy) headers.set("Content-Security-Policy", policy);
    return new Response(method === "HEAD" ? null : source.body, {headers});
  },
};
