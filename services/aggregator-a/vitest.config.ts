import { defineProject } from 'vitest/config';

export default defineProject({
  test: { name: 'aggregator-a', include: ['test/**/*.test.ts'], fileParallelism: false },
});
