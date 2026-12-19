import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.ts"],
    // Browser integration tests launch Chromium and exercise real (paced) page interactions.
    testTimeout: 40_000,
    hookTimeout: 40_000,
  },
})
