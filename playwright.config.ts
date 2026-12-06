import { defineConfig, devices } from '@playwright/test'

const desktopChrome = devices['Desktop Chrome']
const userAgent =
  process.platform === 'darwin'
    ? desktopChrome.userAgent?.replace('Windows NT 10.0; Win64; x64', 'Macintosh; Intel Mac OS X 10_15_7')
    : desktopChrome.userAgent

// Runs against the production build, because the Content Security Policy and service worker only exist there.
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...desktopChrome, userAgent } }],
  webServer: {
    command: 'npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
})
