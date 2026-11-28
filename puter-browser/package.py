"""Package the built Browser.js shell, sandbox and corresponding source."""
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile


def package(build, output, app_origin, sandbox_origin):
    chrome = build / "packages/chrome"
    dist = chrome / "dist"
    index = (dist / "index.html").read_text()
    entry, = re.findall(r'src="/assets/(index-[A-Za-z0-9_-]+\.js)"', index)
    # Verify the origins in the built entry before describing them in the manifest.
    javascript = (dist / "assets" / entry).read_text()
    for origin in (app_origin, sandbox_origin):
        if origin not in javascript:
            raise ValueError(f"The built shell does not contain {origin}")

    output.mkdir()
    (output / "assets").mkdir()
    (output / "sandbox").mkdir()
    for asset in (dist / "assets").iterdir():
        if asset.suffix in {".js", ".css", ".wasm", ".png", ".svg"}:
            shutil.copy2(asset, output / "assets" / asset.name)
    for name in ("index.html", "icon.png", "defaultfavicon.png"):
        shutil.copy2(dist / name, output / name)
    for name in ("controller.html", "sw.js", "controller.sw.js"):
        shutil.copy2(build / "packages/sandbox" / name, output / "sandbox" / name)
    shutil.copy2(build / "LICENSE", output / "LICENSE.txt")
    (output / "manifest.json").write_text(json.dumps({
        "appOrigin": app_origin, "sandboxOrigin": sandbox_origin,
        "entry": "assets/" + entry,
    }) + "\n")

    with tempfile.TemporaryDirectory() as staging:
        source = Path(staging) / "browser.js"
        source.mkdir()
        subprocess.run(["git", "archive", "--output", str(source / "upstream.tar"), "HEAD"],
                       cwd=build, check=True)
        subprocess.run(["tar", "xf", "upstream.tar"], cwd=source, check=True)
        (source / "upstream.tar").unlink()
        for path in (
            "packages/chrome/src/App.tsx", "packages/chrome/src/components/Shell.tsx",
            "packages/chrome/src/index.ts", "packages/chrome/src/salus.ts",
            "packages/chrome/src/services/KVWrapper.ts", "packages/chrome/src/services/TabsService.ts",
            "packages/chrome/src/proxy/index.ts", "packages/chrome/src/proxy/Controller.ts",
            "packages/chrome/src/proxy/wisp.ts", "packages/sandbox/controller.html",
        ):
            shutil.copy2(build / path, source / path)
        (source / "SALUS-BUILD.txt").write_text(
            "Build with Node 24 and pnpm 10.12.1. See CONTRIBUTING.md.\n"
            f"VITE_SALUS_PARENT_ORIGIN={app_origin}\nVITE_ISOLATION_ORIGIN={sandbox_origin}\n"
        )
        subprocess.run(["tar", "czf", str(output / "source.tar.gz"), "-C", staging, "browser.js"], check=True)


if __name__ == "__main__":
    tree, destination, app, sandbox = sys.argv[1:]
    package(Path(tree).resolve(), Path(destination).resolve(), app, sandbox)
