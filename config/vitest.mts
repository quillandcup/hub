import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'

// This suite is split into two Vitest "projects" -- see docs/decisions/TEST_INFRASTRUCTURE_PLAN.md
// and the "Re-introduce Test Parallelism" entry in docs/TODO.md for the fileParallelism
// history:
//
// - "unit": pure-logic/component tests with no DB, no network, no app server. Every
//   dependency is mocked (vi.mock / vi.fn / stubbed global.fetch) or the test is simply
//   pure functions in, assertions out. Runs with Vitest's default full file parallelism
//   -- there's no shared mutable state for these files to race on.
// - "db": integration tests that hit the real local Supabase instance (directly, or via
//   API routes that hit the DB) and/or require the Next.js app server to be running.
//   Keeps fileParallelism: false because these files share fixed fixture identifiers
//   against one shared local Supabase instance and race each other otherwise.
//
// Directory defaults + named exceptions (rather than one-off per-file globs everywhere)
// keep this enforceable: a new file dropped into tests/api/** or tests/dashboard/**
// defaults to "db" (the overwhelmingly common case there), and a new file anywhere else
// defaults to "unit". Only genuine exceptions to that default are called out below.
const DB_ROOT_FILES = [
  'tests/member-details-membership-history.test.ts',
  'tests/member-matching.test.ts',
  'tests/merge-fix-dismissals.test.ts',
]
// tests/api/** files that are actually pure (fully mocked, or plain fs.readFileSync
// source-string assertions) despite living under tests/api/.
const UNIT_EXCEPTIONS_UNDER_API = [
  'tests/api/process-members-trigger.test.ts',
  'tests/api/require-api-permission.test.ts',
]
// tests/lib/** files that actually require the local Supabase instance despite living
// under tests/lib/.
const DB_EXCEPTIONS_UNDER_LIB = [
  'tests/lib/bronze-pagination.test.ts',
  'tests/lib/resubscription-data.test.ts',
  'tests/lib/admin-members-paging.test.ts',
  'tests/lib/universal-search.test.ts',
]

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'node',
    // The shared UI package ships TypeScript source, so Vite has to transform it.
    server: { deps: { inline: ['@codyaray/ui'] } },
    // msw (tests/setup-msw.ts) is not here: the two files that use it import it, which registers its hooks. Starting
    // its interceptors in every file cost setup time for nothing.
    setupFiles: ['./tests/setup.ts', './tests/setup-jsdom.ts'],
    // Only applies with --coverage (pnpm test:unit:coverage / test:db:coverage).
    // Each project writes to its own directory (see the scripts in package.json) so CI
    // can merge the two coverage-final.json files.
    coverage: {
      provider: 'v8',
      // Every source area, so code no test imports shows up as 0% instead of being absent
      // (config files and Checkly checks are left out: they are configuration, not logic).
      include: [
        'src/app/**/*.{ts,tsx}',
        'src/lib/**/*.{ts,tsx}',
        'src/content/**/*.{ts,tsx}',
        'src/modules/**/*.{ts,tsx}',
        'src/components/**/*.{ts,tsx}',
        'src/emails/**/*.{ts,tsx}',
        'scripts/**/*.ts',
        'src/proxy.ts',
        'src/instrumentation.ts',
        'src/instrumentation-client.ts',
      ],
      exclude: ['**/*.d.ts', '**/*.test.*', '**/*.generated.*', 'src/lib/**/types.ts'],
      // json is what scripts/coverage-report.ts reads; html is the browsable report in the artifacts.
      reporter: ['text-summary', 'json', 'html'],
      reportOnFailure: true,
      // No thresholds here: the per-area floors are on the unit and db runs combined, so they live
      // in scripts/coverage-report.ts (AREA_FLOORS), which the CI coverage job runs.
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          // 15s, not the default 5s: on a loaded CI runner (they differ by almost 2x in speed, and the suite uses every
          // core) a component test that takes 2s locally can pass 5s and fail with "timed out in 5000ms". Longer than
          // the 5s Testing Library wait in tests/setup-jsdom.ts, so a missing element still fails with its own message.
          testTimeout: 15_000,
          // Unit tests run in a zone far from UTC and Eastern so a test (or code) that leans on the
          // machine's zone fails here instead of passing in CI (UTC) and breaking on a laptop. To
          // check another zone, run with UNIT_TEST_TZ=<zone> pnpm test:unit.
          env: { TZ: process.env.UNIT_TEST_TZ ?? 'Pacific/Auckland' },
          include: [
            'tests/lib/**/*.test.ts',
            'tests/components/**/*.test.ts',
            'tests/components/**/*.test.tsx',
            'tests/calendar/**/*.test.ts',
            'tests/*.test.ts',
            ...UNIT_EXCEPTIONS_UNDER_API,
          ],
          exclude: [...DB_EXCEPTIONS_UNDER_LIB, ...DB_ROOT_FILES],
        },
      },
      {
        extends: true,
        test: {
          name: 'db',
          include: [
            'tests/api/**/*.test.ts',
            'tests/dashboard/**/*.test.ts',
            'tests/email/**/*.test.ts',
            ...DB_EXCEPTIONS_UNDER_LIB,
            ...DB_ROOT_FILES,
          ],
          exclude: [...UNIT_EXCEPTIONS_UNDER_API, 'tests/api/smoke/**'],
          // See the file-level comment above -- these tests share one local Supabase
          // instance (and, for some, the same Next app server) using fixed fixture
          // identifiers, so running files in parallel causes flaky cross-file collisions.
          fileParallelism: false,
        },
      },
      {
        // The few tests that go over HTTP to the built app (`pnpm start`, or TEST_API_BASE_URL). A project of their
        // own so CI can run the rest of the db suite while the production build is still running, and these after
        // it. `pnpm test` still runs them with everything else.
        extends: true,
        test: {
          name: 'smoke',
          include: ['tests/api/smoke/**/*.test.ts'],
        },
      },
    ],
  },
  resolve: {
    // `@/` is src/, except for the three root folders tests and app code import by it (mirrors `paths` in tsconfig.json).
    alias: [
      { find: /^@\/(config|scripts|tests)\//, replacement: path.resolve(import.meta.dirname, '..') + '/$1/' },
      { find: '@', replacement: path.resolve(import.meta.dirname, '..', 'src') },
    ],
  },
})
