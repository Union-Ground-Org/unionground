import typescriptParser from '@typescript-eslint/parser';
import reactHooks from 'eslint-plugin-react-hooks';

export default [{
  files: ['src/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}', 'app/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}'],
  ignores: ['src/**/*.test.{js,jsx,ts,tsx,mjs,cjs,mts,cts}', 'app/**/*.test.{js,jsx,ts,tsx,mjs,cjs,mts,cts}'],
  languageOptions: { parser: typescriptParser, parserOptions: { ecmaFeatures: { jsx: true } } },
  linterOptions: { reportUnusedDisableDirectives: 'warn' },
  plugins: { 'react-hooks': reactHooks },
  rules: {
    'no-debugger': 'error',
    'no-duplicate-case': 'error',
    'no-unreachable': 'error',
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'warn',
  },
}];
