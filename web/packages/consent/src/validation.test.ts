import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parsePolicy, safeURL, validateConfig } from "./validation.js";
const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../../testdata/${name}`, import.meta.url), "utf8"));
const fixtures = read("policies.json") as { name: string; valid: boolean; policy: unknown }[];
const urls = read("urls.json") as { url: string; path: boolean; absolute: boolean }[];
describe("shared Go/browser URL fixtures", () => {
  for (const fixture of urls) {
    it(JSON.stringify(fixture.url), () => {
      expect([safeURL(fixture.url, true), safeURL(fixture.url)]).toEqual([
        fixture.path,
        fixture.absolute,
      ]);
    });
  }
  it("treats the same text as blank as the Go validator", () => {
    const policy = parsePolicy(fixtures[0]?.policy);
    if (!policy) throw new Error("Missing fixture");
    for (const title of ["", " \n\t", "\ufeff", "\u0085", "\u00a0\u2003"]) {
      const notices = { en: { title, description: "Choose.", privacy_url: "/privacy" } };
      expect(parsePolicy({ ...policy, notices })).toBeNull();
    }
  });
});
describe("shared Go/browser policy fixtures", () => {
  for (const fixture of fixtures) {
    it(fixture.name, () => {
      expect(parsePolicy(fixture.policy) !== null).toBe(fixture.valid);
    });
  }
  it("rejects undeclared service eligibility and cross-origin receipt routes", () => {
    const policy = parsePolicy(fixtures[0]?.policy);
    const base = { enabled: true, policy, allowed_services: [], recheck_after_seconds: 10 };
    expect(validateConfig(base)).toBe(true);
    expect(validateConfig({ ...base, allowed_services: ["unknown"] })).toBe(false);
    expect(validateConfig({ ...base, receipt_url: "https://other.example/receipts" })).toBe(false);
  });
});
