import { defineProject } from 'vitest/config';

export default defineProject({
  test: { name: 'owner-client', include: ['test/**/*.test.ts'] },
});
