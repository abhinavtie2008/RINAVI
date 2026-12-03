import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      reporter: ["text"],
      // Measured on 2026-12-03 at 78.52% statements, 83.75% functions and
      // 78.74% lines; the floors sit a few points under so an honest PR does
      // not trip them but a deleted test or behaviour does.
      thresholds: { statements: 76, functions: 81, lines: 76 },
    },
  },
});
