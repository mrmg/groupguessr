import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/groupguessr/',
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
