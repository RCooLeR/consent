import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parsePolicy, validateConfig } from "./validation.js";
const fixtures = JSON.parse(
  readFileSync(new URL("../../../../testdata/policies.json", import.meta.url), "utf8"),
) as { name: string; valid: boolean; policy: unknown }[];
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
