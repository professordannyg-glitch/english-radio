import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["**/*.test.ts"],
    // The longest tests plan whole weeks; a busy computer must not fail them.
    testTimeout: 60_000,
    exclude: ["node_modules/**", ".next/**"],
  },
});
