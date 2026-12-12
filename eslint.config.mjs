import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginReact from 'eslint-plugin-react'
import eslintPluginReactHooks from 'eslint-plugin-react-hooks'
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh'

export default defineConfig(
  // scripts/fixtures 是给 MCP 自检脚本用的出片源码样例（原样写进技能工程里跑），
  // 不是本仓库运行的代码，按产品规则查它会逼着往样例里塞 TS 标注。
  {
    ignores: [
      'resources/motion-showreel/**',
      '**/node_modules',
      '**/dist',
      '**/out',
      '.publish-snapshot/**',
      'scripts/fixtures',
      // 本地随手脚本（音效试听、结构体检），不进仓库，也不该按产品代码的规矩要求
      '.workbuddy/**'
    ]
  },
  tseslint.configs.recommended,
  eslintPluginReact.configs.flat.recommended,
  eslintPluginReact.configs.flat['jsx-runtime'],
  {
    settings: {
      react: {
        version: 'detect'
      }
    }
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': eslintPluginReactHooks,
      'react-refresh': eslintPluginReactRefresh
    },
    rules: {
      ...eslintPluginReactHooks.configs.recommended.rules,
      ...eslintPluginReactRefresh.configs.vite.rules
    }
  },
  {
    // 门禁脚本是纯 JS，写不了 TS 返回类型标注
    files: ['scripts/**/*.mjs'],
    rules: { '@typescript-eslint/explicit-function-return-type': 'off' }
  },
  eslintConfigPrettier
)
