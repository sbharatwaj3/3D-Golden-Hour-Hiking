import { defineConfig } from '@playwright/test';

/** One smoke test against the local dev server. Uses software rendering, so it also runs without a graphics card. */
export default defineConfig({
  testDir: 'tests/smoke',
  timeout: 180_000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    viewport: { width: 640, height: 420 },
    launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  webServer: { command: 'npm run dev -- --strictPort', url: 'http://127.0.0.1:5173', reuseExistingServer: true },
});
