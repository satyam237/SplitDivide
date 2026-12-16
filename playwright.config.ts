import { defineConfig } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 3109);
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: './tests/e2e',
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: {
    command: `pnpm start --hostname 127.0.0.1 --port ${port}`,
    url: baseURL, reuseExistingServer: false,
  },
});
