// Package the browser entry point for script-tag consumers and Go embedding.
import { build } from "esbuild";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = fileURLToPath(new URL("../", import.meta.url));
const embedded = new URL("../../browser/dist/", import.meta.url);
await mkdir(embedded, { recursive: true });
await build({
  absWorkingDir: root,
  entryPoints: ["packages/consent/src/runtime.ts"],
  outfile: fileURLToPath(new URL("consent.js", embedded)),
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2022",
  legalComments: "none",
  charset: "utf8",
});
await build({
  absWorkingDir: root,
  entryPoints: ["packages/consent/src/consent.css"],
  outfile: fileURLToPath(new URL("consent.css", embedded)),
  minify: true,
});
await copyFile(
  new URL("consent.css", embedded),
  new URL("../packages/consent/dist/consent.css", import.meta.url),
);
await copyFile(
  new URL("../../LICENSE", import.meta.url),
  new URL("../packages/consent/LICENSE", import.meta.url),
);
await copyFile(
  new URL("../../LICENSE", import.meta.url),
  new URL("../packages/consent-react/LICENSE", import.meta.url),
);
const size =
  gzipSync(await readFile(new URL("consent.js", embedded))).length +
  gzipSync(await readFile(new URL("consent.css", embedded))).length;
if (size > 25 * 1024) throw new Error(`Consent visitor assets exceed 25 KiB gzip: ${size} bytes`);
process.stdout.write(`Visitor assets: ${size} bytes gzip\n`);
