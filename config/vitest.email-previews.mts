import { defineConfig } from 'vitest/config'
import path from 'path'

// The email rendering job (tests/email-previews/, docs/product/EMAIL_BROADCASTS.md "Rendering previews"). Its own config, not a
// project of vitest.mts, so `pnpm test` never starts a browser: run it with `pnpm email:previews`.
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./tests/setup.ts', './tests/setup-jsdom.ts'],
    include: ['tests/email-previews/**/*.preview.ts'],
    testTimeout: 300_000,
    env: { TZ: 'UTC' },
  },
  resolve: {
    alias: [
      { find: /^@\/(config|scripts|tests)\//, replacement: path.resolve(import.meta.dirname, '..') + '/$1/' },
      { find: '@', replacement: path.resolve(import.meta.dirname, '..', 'src') },
    ],
  },
})
