import { defineConfig } from "vitest/config";

// The sample data's times follow the computer's time zone, so the tests fix it.
export default defineConfig({ test: { env: { TZ: "UTC" } } });
