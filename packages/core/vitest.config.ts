import { configDefaults, defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    // These two import ../../store-sqlite, a package that is not in this repo (the app does not use it).
    exclude: [...configDefaults.exclude, "test/OffThread.test.ts", "test/RiskLatency.test.ts"]
  }
})
