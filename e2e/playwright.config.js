'use strict';

const { defineConfig } = require('playwright/test');

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: '*.test.js',
  outputDir: 'test-results',
  reporter: 'list',
  forbidOnly: !!process.env.CI,
  workers: 3,
  timeout: 90000,
  use: { screenshot: 'only-on-failure' },
  projects: ['chromium', 'firefox', 'webkit'].map(browserName => ({
    name: browserName,
    use: { browserName },
  })),
});
