import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    fileParallelism: false,
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      reportsDirectory: 'coverage',
      include: ['src/rules/**/*.ts', 'src/server/**/*.ts'],
      exclude: ['src/server/index.ts', 'src/server/cluster.ts'],
    },
  },
});
