#!/usr/bin/env node
require('../dist/cli').main(process.argv.slice(2)).catch((err) => {
  console.error('buglens: fatal error:', err && err.stack ? err.stack : err);
  process.exit(1);
});
