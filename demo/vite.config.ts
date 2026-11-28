import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  root:fileURLToPath(new URL("./",import.meta.url)),
  base:"/inbox/test-setup-assets/",
  plugins:[tailwindcss()],
  esbuild:{jsx:"automatic"},
  build:{outDir:"../public/test-setup",emptyOutDir:true},
});
