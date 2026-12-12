'use strict';

const neostandard = require('neostandard');

// Flat config (ESLint 9+). neostandard replaces the unmaintained
// eslint-config-standard, which never supported ESLint 9 or later.
module.exports = [
  ...neostandard({ env: ['node', 'mocha'] }),
  {
    rules: {
      '@stylistic/semi': ['error', 'always']
    }
  }
];
