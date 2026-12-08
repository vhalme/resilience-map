import { defineConfig } from 'vitest/config';

// One test run over every workspace package that has its own vitest config.
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/*', 'services/aggregator-a'],
  },
});
