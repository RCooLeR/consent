import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { conditions: ["@rcooler/source", "module", "browser", "development|production"] },
  ssr: { resolve: { conditions: ["@rcooler/source", "module", "node", "development|production"] } },
  test: {
    include: ["packages/*/src/**/*.test.{ts,tsx}"],
    environment: "node",
    env: { TZ: "America/New_York" },
    css: true,
  },
});
