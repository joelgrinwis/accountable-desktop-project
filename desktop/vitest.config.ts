import { configDefaults, defineConfig } from "vitest/config";

// The sample data's times follow the computer's time zone, so the tests fix it.
// The compiled copy in dist/ is the app's, not tests to run.
export default defineConfig({
  test: {
    env: { TZ: "UTC" },
    exclude: [...configDefaults.exclude, "dist/**"],
    // On when npm test asks for it, so a run while working stays quick.
    coverage: {
      provider: "v8",
      include: ["**/*.ts"],
      exclude: ["**/*.test.ts", "dist/**", "**/testing.ts", "**/area-testing.ts"],
      reporter: ["text-summary"],
      thresholds: { lines: 80, statements: 80, functions: 80, branches: 80 },
    },
  },
});
