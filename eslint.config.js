import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      // electron-vite output
      'apps/owner-client/out/**',
      // Kotlin platform stand-in: Gradle output, not our JavaScript
      'services/platform/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // The owner client's window is a browser page: browser globals, React hooks rules
    files: ['apps/owner-client/src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // All API calls go through src/auth/api.ts, which adds the CSRF header and notices a
    // lost session (ADR 0016). A direct fetch would silently skip both.
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/auth/api.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: "Use api() from 'src/auth/api.ts' (CSRF header, 401)." },
      ],
    },
  },
  {
    files: ['**/*.{js,cjs}'],
    ...tseslint.configs.disableTypeChecked,
  },
);
