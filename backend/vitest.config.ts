import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globalSetup: ['./tests/global-setup.ts'],
    // Alle Tests teilen sich eine Test-Datenbank, deshalb nacheinander
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
})
