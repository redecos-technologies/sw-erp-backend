import babelParser from '@babel/eslint-parser';

export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'src/generated/**'],
  },
  {
    files: ['src/**/*.ts', 'src/**/*.js'],
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          presets: ['@babel/preset-typescript'],
        },
      },
    },
    rules: {
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'no-debugger': 'error',
    },
  },
  {
    files: ['src/modules/**/*.ts', 'src/modules/**/*.js'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/infrastructure/prisma/prisma-client*',
                '**/prisma-client*',
                '*prisma-client*',
              ],
              importNames: ['systemPrisma'],
              message:
                'Forbidden: Domain business modules under src/modules/** must never import systemPrisma. All tenant database operations must use executeTenantTransaction or withTenantTransaction.',
            },
          ],
        },
      ],
    },
  },
];
