import { defineProject } from 'vitest/config';

export default defineProject({
  test: { name: 'native-login', include: ['test/**/*.test.ts'] },
});
