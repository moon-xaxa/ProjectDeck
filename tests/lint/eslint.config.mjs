// Prüft alle JavaScript-Dateien des Projekts. Aufruf: npm run lint --prefix tests/lint
import js from '@eslint/js';
import globals from 'globals';

export default [
  js.configs.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // (…, _) => und catch ohne Verwendung sind Absicht; { weg, ...rest } lässt ein Feld weg
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
      eqeqeq: 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      'no-implied-eval': 'error',
      'no-shadow-restricted-names': 'error',
    },
  },
  // Oberfläche: Module im Browser
  {
    files: ['web/**/*.js'],
    languageOptions: { sourceType: 'module', globals: globals.browser },
    rules: {
      // Nutzertexte nie als HTML einsetzen (siehe docs/ENTWICKLUNG.md)
      'no-restricted-properties': ['error',
        ...['innerHTML', 'outerHTML', 'insertAdjacentHTML'].map((property) => ({ property, message: 'Texte nur über textContent einsetzen.' }))],
    },
  },
  // Einfache Skripte, vor den Modulen geladen
  {
    files: ['web/demo.js', 'web/i18n/*.js', 'tests/ui/*.js', 'app/src-tauri/src/*.js'],
    languageOptions: { sourceType: 'script', globals: globals.browser },
  },
  { files: ['tests/**/*.mjs'], languageOptions: { globals: globals.node } },
];
