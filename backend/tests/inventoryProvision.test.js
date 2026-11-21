import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('inventory provisioning requires explicit authorization and never falls back to application credentials', () => {
  const script = fileURLToPath(new URL('../scripts/provision-room-inventory.js', import.meta.url));
  const env = { ...process.env, MONGODB_URI: 'never-use-application-credentials' };
  delete env.INVENTORY_PROVISION_URI;
  for (const args of [[], ['--database=empty_test', '--confirm-empty-database']]) {
    const result = spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8', timeout: 5000 });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Provide INVENTORY_PROVISION_URI/);
    assert.doesNotMatch(result.stderr + result.stdout, /never-use-application-credentials|mongodb:\/\//);
  }
});

test('existing-database initializer requires explicit database confirmation', () => {
  const script = fileURLToPath(new URL('../scripts/initialize-missing-room-inventory.js', import.meta.url));
  const env = { ...process.env, MONGODB_URI: 'never-use-application-credentials' };
  delete env.INVENTORY_INITIALIZATION_URI;
  const result = spawnSync(process.execPath, [script, '--database=SmartHostelManagementSystem', '--confirm-database=SmartHostelManagementSystem', '--confirm-missing-inventory'], { env, encoding: 'utf8', timeout: 5000 });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Provide INVENTORY_INITIALIZATION_URI/);
  assert.doesNotMatch(result.stderr + result.stdout, /never-use-application-credentials|mongodb:\/\//);
});
