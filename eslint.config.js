export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'src/generated/**', '**/*.ts'],
  },
  {
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    rules: {
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'no-debugger': 'error',
    },
  },
];
