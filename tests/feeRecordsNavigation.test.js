import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('dashboard dispatches Fee Records to the role-specific live component', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /case 'Fee Records':return own\?<StudentFeeRecords user=\{currentUser\}\/>:ward\?<WardenFeeRecords\/>:role==='Admin'\?<AdminFeeRecords\/>/);
});
