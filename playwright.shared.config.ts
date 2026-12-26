import { defineConfig } from '@playwright/test';

const port = Number(process.env.SHARED_E2E_PORT ?? 3110);
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: './tests/shared',
  use: { baseURL, trace: 'retain-on-failure', serviceWorkers: 'block' },
  webServer: {
    // A shared-mode production build; no connection to a real Supabase project.
    env: {
      NEXT_DIST_DIR: '.next-shared',
      NEXT_PUBLIC_SHARED_MODE: 'true', NEXT_PUBLIC_AUTH_EMAIL_MODE: 'code', NEXT_PUBLIC_AUTH_PHONE_ENABLED: 'true',
      NEXT_PUBLIC_SUPABASE_URL: 'https://splitdvide.example.test',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture', DATABASE_URL: 'postgres://unused@127.0.0.1:1/unused',
    },
    command: `pnpm build && pnpm start --hostname 127.0.0.1 --port ${port}`,
    url: baseURL, reuseExistingServer: false, timeout: 120_000,
  },
});
