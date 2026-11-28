import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const absWorkingDir = fileURLToPath(new URL("../", import.meta.url));

await Promise.all([
  build({
    absWorkingDir,
    entryPoints: ["src/astryx.css"],
    bundle: true,
    minify: true,
    loader: { ".woff2": "file" },
    assetNames: "fonts/[name]-[hash]",
    outfile: "public/astryx.css",
  }),
  build({
    absWorkingDir,
    entryPoints: ["src/server.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    banner: {
      js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
    },
    outfile: "server.mjs",
  }),
  build({
    absWorkingDir,
    entryPoints: ["src/client.tsx"],
    bundle: true,
    platform: "browser",
    format: "esm",
    target: "es2022",
    jsx: "automatic",
    minify: true,
    outfile: "public/app.js",
  }),
]);
