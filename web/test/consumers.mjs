import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Resolve through the workspace links, as an ESM consumer would, after build.
const consent = await import("@rcooler/consent");
const react = await import("@rcooler/consent-react");
for (const name of [
  "createConsent",
  "initializeConsent",
  "mountConsent",
  "deferredScript",
  "mountIframePlaceholder",
  "registerGA4",
  "registerVendors",
  "mountDeclaredResources",
  "validateConfig",
]) {
  assert.equal(typeof consent[name], "function", `missing browser export ${name}`);
}
for (const name of ["ConsentSettingsEditor", "ConsentPreview", "validSettings", "previewPolicy"]) {
  assert.equal(typeof react[name], "function", `missing React export ${name}`);
}
const css = import.meta.resolve("@rcooler/consent/consent.css");
assert.ok(readFileSync(fileURLToPath(css), "utf8").length > 0, "stylesheet is empty");

// Compile a virtual consumer against published declaration entry points.
const fixture = fileURLToPath(new URL("./consumer-fixture.ts", import.meta.url));
const source = `
import { initializeConsent, deferredScript, type ConsentController } from "@rcooler/consent";
import { ConsentSettingsEditor, ConsentPreview, validSettings, type ConsentSettingsValue } from "@rcooler/consent-react";
const options: Parameters<typeof initializeConsent>[0] = { configURL: "/consent/config" };
declare const controller: ConsentController;
controller.register("service", deferredScript("https://example.com/service.js"));
declare const settings: ConsentSettingsValue;
validSettings(settings);
void [options, ConsentSettingsEditor, ConsentPreview];
`;
const options = {
  noEmit: true,
  strict: true,
  skipLibCheck: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
};
const host = ts.createCompilerHost(options);
const originalRead = host.readFile.bind(host);
const originalExists = host.fileExists.bind(host);
const normalizedPath = (path) => path.replaceAll("\\", "/").toLowerCase();
const isFixture = (path) => normalizedPath(path) === normalizedPath(fixture);
host.readFile = (path) => (isFixture(path) ? source : originalRead(path));
host.fileExists = (path) => isFixture(path) || originalExists(path);
const program = ts.createProgram([fixture], options, host);
const diagnostics = ts.getPreEmitDiagnostics(program);
assert.equal(
  diagnostics.length,
  0,
  ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: (path) => path,
    getCurrentDirectory: host.getCurrentDirectory,
    getNewLine: () => "\n",
  }),
);

// Dry runs inspect the published tarball manifest without writing an archive.
assert.ok(process.env.npm_execpath, "run this check through npm run test:consumers");
for (const [name, expected] of [
  ["consent", ["dist/index.js", "dist/index.d.ts", "dist/consent.css", "README.md", "LICENSE"]],
  ["consent-react", ["dist/index.js", "dist/index.d.ts", "README.md", "LICENSE"]],
]) {
  const cwd = fileURLToPath(new URL(`../packages/${name}/`, import.meta.url));
  const output = execFileSync(
    process.execPath,
    [process.env.npm_execpath, "pack", "--dry-run", "--json", "--ignore-scripts"],
    { cwd, encoding: "utf8" },
  );
  const manifest = JSON.parse(output);
  // npm 11 returns an array; npm 12 keys the same manifests by package name.
  const pack = Array.isArray(manifest) ? manifest[0] : manifest[`@rcooler/${name}`];
  assert.ok(pack && Array.isArray(pack.files), `${name} package manifest is missing`);
  const files = new Set(pack.files.map((file) => file.path));
  for (const path of expected) assert.ok(files.has(path), `${name} package omits ${path}`);
  assert.ok(
    ![...files].some((path) => path.startsWith("src/") || path.includes(".test.")),
    `${name} package contains source or tests`,
  );
}
console.log("Package ESM exports, declarations, stylesheet and pack manifests verified.");
