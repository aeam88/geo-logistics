import { defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: "happy-dom",
    globals: true,
    // Los E2E de Playwright viven en tests/e2e y los corre `npm run test:e2e`.
    // Sin este include, Vitest intentaría ejecutarlos como unitarios.
    include: ["tests/**/*.test.ts"],
  },
});
