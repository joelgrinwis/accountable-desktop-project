import { configDefaults, defineConfig } from "vitest/config";

// The sample data's times follow the computer's time zone, so the tests fix it.
// The compiled copy in dist/ is the app's, not tests to run.
export default defineConfig({ test: { env: { TZ: "UTC" }, exclude: [...configDefaults.exclude, "dist/**"] } });
