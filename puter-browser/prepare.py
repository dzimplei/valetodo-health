"""Prepare a Puter Browser.js source tree pinned to the validated upstream build."""
from pathlib import Path
import sys

root = Path(sys.argv[1]).resolve()
chrome = root / 'packages/chrome'
src = chrome / 'src'


def replace(path, old, new):
    content = path.read_text()
    if content.count(old) != 1:
        raise ValueError(f'Unexpected upstream source in {path.name}')
    path.write_text(content.replace(old, new))


(src / 'salus.ts').write_bytes(Path(__file__).with_name('integration.ts').read_bytes())
app = src / 'App.tsx'
replace(app, '\t\t\tchildren: any;', '\t\t\tchildren: any;\n\t\t\tportalOnly?: boolean;')
replace(app, '\treturn (\n\t\t<div\n\t\t\tid="app"', '''	if (this.portalOnly) {
		return <div id="app"><div id="main">{this.children}</div></div>;
	}

	return (
		<div
			id="app"''')
replace(app, 'let built = <App>{shell}</App>;', 'let built = <App portalOnly>{shell}</App>;')
shell = src / 'components/Shell.tsx'
replace(shell, 'role="tabpanel"\n\t\t\t\taria-labelledby={"tab-label-" + tab.id}',
        'role="region"\n\t\t\t\taria-label={use(tab.title)}')
index = src / 'index.ts'
replace(index, 'import { mount } from "./App.tsx";', 'import { mount } from "./App.tsx";\nimport { portal, registerPortalSession, restrictCookieDomains } from "./salus";')
replace(index, 'setWispUrl(import.meta.env.VITE_WISP_URL);', 'await setWispUrl(portal.relay);')
replace(index, 'puterBranding && needSignIn ? "puter" : "localstorage"', '"memory"')
replace(index, 'new ProfileService(await kv.get(profile.storageKey));', '''new ProfileService(null);
		profileService.bookmarks = [];
		restrictCookieDomains(profileService.cookieJar);
		profileService.cookieJar.load(JSON.stringify(Object.fromEntries(portal.cookies.map(cookie =>
			[`${cookie.domain}@${cookie.path}@${cookie.name}`, cookie]))));
		registerPortalSession(() => profileService.cookieJar.dump());''')
tabs = src / 'services/TabsService.ts'
replace(tabs, 'import { mountedPromise } from "../App.tsx";', 'import { mountedPromise } from "../App.tsx";\nimport { portal } from "../salus";')
replace(tabs, 'const tab = new Tab({});', 'const tab = new Tab({ url: new URL(portal.start) });')
kv = src / 'services/KVWrapper.ts'
replace(kv, 'type KVType = "localstorage" | "puter";', 'type KVType = "localstorage" | "puter" | "memory";')
replace(kv, 'prefix = "bjs-";', 'prefix = "bjs-";\n\tprivate memory = new Map<string, string>();')
for method, action in {
    'rawget(key: string): Promise<string | null>': 'return this.memory.get(key) ?? null;',
    'rawset(key: string, value: string): Promise<void>': 'this.memory.set(key, value); return;',
    'remove(key: string): Promise<void>': 'this.memory.delete(key); return;',
    'has(key: string): Promise<boolean>': 'return this.memory.has(key);',
}.items():
    replace(kv, f'async {method} {{', f'async {method} {{\n\t\tif (this.type === "memory") {{ {action} }}')
replace(src / 'proxy/index.ts', '"/~/sj/"', '"/__salus_puter/p/"')
controller = src / 'proxy/Controller.ts'
replace(controller, 'import { basePrefix, isIsolated } from ".";', 'import { basePrefix, isIsolated } from ".";\nimport { portal } from "../salus";')
replace(controller, '${hashDomain(getRootDomain(url))}.${originurl.host}', 'slb-${portal.namespace}-${hashDomain(getRootDomain(url))}-${originurl.host}')
replace(controller, 'baseurl.href + "controller.html"', 'baseurl.href + "__salus_puter/controller.html"')
transport = src / 'proxy/wisp.ts'
replace(transport, '\t\thost === "127.0.0.1" || host.endsWith("localhost");', '\t\tfalse;')
sandbox = root / 'packages/sandbox/controller.html'
replace(sandbox, '.register("/sw.js", {', '.register("/__salus_puter/sw.js", {')
