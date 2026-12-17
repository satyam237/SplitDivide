import { defineConfig } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 3109);
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: './tests/e2e',
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: {
    command: `pnpm start --hostname 127.0.0.1 --port ${port}`,
    // Keep the preview suite local even when .env.local opts into shared mode.
    // NEXT_DIST_DIR lets parallel worktrees build into their own output directory.
    env: { NEXT_PUBLIC_SHARED_MODE: 'false', DATABASE_URL: '',
      NEXT_DIST_DIR: process.env.NEXT_DIST_DIR ?? '.next' },
    url: baseURL, reuseExistingServer: false,
  },
});
