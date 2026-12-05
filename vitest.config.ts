import { defineConfig } from "vitest/config";

// Test logic thuần (không cần DOM). Các test nằm cạnh module được kiểm thử.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
