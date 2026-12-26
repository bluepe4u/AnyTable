'use strict';

const { defineConfig } = require('playwright/test');

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: '*.test.js',
  // Keep local screenshots in an ignored folder. Actions uploads from e2e/test-results.
  outputDir: process.env.GITHUB_ACTIONS ? 'test-results' : '../node_modules/playwright-results',
  reporter: 'list',
  forbidOnly: !!process.env.CI,
  workers: 2,
  fullyParallel: true,
  timeout: 90000,
  use: { actionTimeout: 30000, navigationTimeout: 30000, screenshot: 'only-on-failure' },
  projects: ['chromium', 'firefox', 'webkit'].map(browserName => ({
    name: browserName,
    use: { browserName },
  })),
});
