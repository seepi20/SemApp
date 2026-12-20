import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@semapp/shared': fileURLToPath(new URL('../packages/shared/src/index.ts', import.meta.url)) },
  },
  server: { fs: { allow: ['..'] } },
  test: {
    // Los tests de packages/shared (reglas de exactitud, reloj) corren aquí también.
    include: ['test/**/*.test.ts', '../packages/shared/test/**/*.test.ts'],
    root: fileURLToPath(new URL('.', import.meta.url)),
  },
});
