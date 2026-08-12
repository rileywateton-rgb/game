'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');

// Keep tests away from the user's real configuration.
process.env.VPN_BROWSER_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'vpnb-test-'));
delete process.env.HTTPS_PROXY;
delete process.env.https_proxy;
delete process.env.VPN_BROWSER_UPSTREAM;

const suites = [];
let current = null;

function describe(name, fn) {
  current = { name, tests: [] };
  suites.push(current);
  fn();
  current = null;
}

function it(name, fn) {
  if (!current) throw new Error('it() outside describe()');
  current.tests.push({ name, fn });
}

const assert = {
  ok(value, message) {
    if (!value) throw new Error(message || `Expected a truthy value, got ${JSON.stringify(value)}`);
  },
  equal(actual, expected, message) {
    if (actual !== expected) {
      throw new Error(message || `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  },
  deepEqual(actual, expected, message) {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) throw new Error(message || `Expected ${b}, got ${a}`);
  },
  includes(haystack, needle, message) {
    if (!String(haystack).includes(needle)) {
      throw new Error(message || `Expected output to include ${JSON.stringify(needle)}`);
    }
  },
  excludes(haystack, needle, message) {
    if (String(haystack).includes(needle)) {
      throw new Error(message || `Expected output NOT to include ${JSON.stringify(needle)}`);
    }
  },
  async rejects(promise, message) {
    try {
      await promise;
    } catch (err) {
      return err;
    }
    throw new Error(message || 'Expected the promise to reject');
  },
};

global.describe = describe;
global.it = it;
global.assert = assert;

const FILES = process.env.ONLY ? [process.env.ONLY] : ['unit.test.js', 'integration.test.js'];

async function main() {
  for (const file of FILES) require(path.join(__dirname, file));

  let passed = 0;
  let failed = 0;
  const failures = [];
  const started = Date.now();

  for (const suite of suites) {
    process.stdout.write(`\n\x1b[1m${suite.name}\x1b[0m\n`);
    for (const test of suite.tests) {
      const testStart = Date.now();
      try {
        await test.fn();
        passed += 1;
        process.stdout.write(`  \x1b[32m✓\x1b[0m ${test.name} \x1b[90m(${Date.now() - testStart}ms)\x1b[0m\n`);
      } catch (err) {
        failed += 1;
        failures.push({ suite: suite.name, test: test.name, err });
        process.stdout.write(`  \x1b[31m✗\x1b[0m ${test.name}\n`);
        process.stdout.write(`    \x1b[31m${err.message}\x1b[0m\n`);
      }
    }
  }

  process.stdout.write(
    `\n${failed ? '\x1b[31m' : '\x1b[32m'}${passed} passed, ${failed} failed\x1b[0m ` +
      `in ${((Date.now() - started) / 1000).toFixed(1)}s\n`
  );

  if (failures.length) {
    process.stdout.write('\nFailures:\n');
    for (const failure of failures) {
      process.stdout.write(`\n  ${failure.suite} › ${failure.test}\n${failure.err.stack}\n`);
    }
  }

  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  process.stderr.write(`Test runner crashed: ${err.stack}\n`);
  process.exit(1);
});
