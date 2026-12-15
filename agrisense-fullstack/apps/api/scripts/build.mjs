// Bundles the API (and the shared workspace package) into one file: dist/server.js.
// Production dependencies are bundled in too, so the Azure App Service deployment is a single file plus package.json.
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";

mkdirSync("dist", { recursive: true });
await build({
  entryPoints: ["src/server.ts", "src/cli/migrate.ts", "src/cli/ingest.ts"],
  outdir: "dist",
  entryNames: "[dir]/[name]",
  outbase: "src",
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  sourcemap: true,
  minify: false,
  logLevel: "info",
});
// App Service only needs a start command; this keeps `npm start` working from the artifact.
writeFileSync(
  "dist/package.json",
  JSON.stringify({ name: "agrisense-api", private: true, main: "server.js", scripts: { start: "node server.js" }, engines: { node: ">=20" } }, null, 2),
);
