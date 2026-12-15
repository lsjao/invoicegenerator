import { defineConfig } from '@playwright/test';

// Every test file runs twice: against the source files, and against the built site (dist/) served with its real headers.
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.mjs',
  timeout: 120000,
  workers: 1,
  reporter: [['list']],
  use: { viewport: { width: 1366, height: 800 } },
  projects: [
    { name: 'src', use: { baseURL: 'http://127.0.0.1:4173' } },
    { name: 'dist', use: { baseURL: 'http://127.0.0.1:4174' } },
  ],
  webServer: [
    { command: 'python -m http.server 4173 --bind 127.0.0.1', url: 'http://127.0.0.1:4173/index.html', reuseExistingServer: true, timeout: 30000 },
    { command: 'node build.mjs && node tests/serve-dist.mjs', url: 'http://127.0.0.1:4174/index.html', reuseExistingServer: false, timeout: 60000 },
  ],
});
