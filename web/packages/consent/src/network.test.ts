import { describe, expect, it, vi } from "vitest";
import { fetchJSON, sameOriginURL } from "./network.js";
describe("bounded first-party transport", () => {
  it("omits credentials and refuses redirects/caches", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response("{}", { headers: { "Content-Type": "application/json; charset=utf-8" } }),
      );
    await fetchJSON(new URL("https://example.test/config"), {}, fetcher);
    expect(fetcher).toHaveBeenCalledWith(
      "https://example.test/config",
      expect.objectContaining({
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
      }),
    );
    expect(fetcher.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });
  it("rejects oversized, malformed and non-JSON responses", async () => {
    for (const response of [
      new Response("x".repeat(262145), { headers: { "Content-Type": "application/json" } }),
      new Response("{", { headers: { "Content-Type": "application/json" } }),
      new Response("{}"),
    ]) {
      await expect(
        fetchJSON(new URL("https://example.test/config"), {}, vi.fn().mockResolvedValue(response)),
      ).rejects.toThrow();
    }
  });
  it("rejects foreign, credentialed and fragment-bearing endpoints", () => {
    for (const source of [
      "https://other.test/config",
      "https://user:pass@example.test/config",
      "/config#fragment",
      "javascript:alert(1)",
    ]) {
      expect(() => sameOriginURL(source, "https://example.test")).toThrow();
    }
    expect(sameOriginURL("/config", "https://example.test").href).toBe(
      "https://example.test/config",
    );
  });
});
