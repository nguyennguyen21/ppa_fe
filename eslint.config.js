import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: ['src/lib/api.ts'],
    rules: {
      'no-irregular-whitespace': 'off',
    },
  },
  {
    files: ['src/shared/hook/backend-data-context.tsx', 'src/pages/ComparePage.tsx', 'src/pages/DetectPage.tsx', 'src/pages/InternetCheckPage.tsx'],
    rules: {
      'react-hooks/set-state-in-effect': 'off',
    },
  },
])
