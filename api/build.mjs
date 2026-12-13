// Bundles each Lambda into dist/<name>/index.mjs. The AWS SDK v3 is part of the Node.js 22 runtime,
// so it stays external; Terraform zips each folder.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const absWorkingDir = fileURLToPath(new URL(".", import.meta.url)); // paths below are relative to api/

for (const [name, entry] of [["api", "src/handler.ts"], ["ingest", "src/ingestHandler.ts"]]) {
  await build({ absWorkingDir, entryPoints: [entry], outfile: `dist/${name}/index.mjs`, bundle: true, platform: "node", target: "node22", format: "esm", external: ["@aws-sdk/*"], minify: true, sourcemap: false, logLevel: "warning",
    banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" } });
}
console.log("built dist/api and dist/ingest");
