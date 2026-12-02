import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "../../artifacts/api-server/node_modules/vitest/dist/config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: __dirname,
  test: {
    environment: "node",
    globals: false,
    pool: "forks",
    fileParallelism: false,
    include: ["tiers/**/*.test.ts"],
    globalSetup: ["./globalSetup.ts"],
    testTimeout: 90_000,
    hookTimeout: 180_000,
  },
});
