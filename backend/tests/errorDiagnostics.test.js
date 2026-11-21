import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeErrorMessage } from '../src/app.js';

test('error message diagnostics redact credentials while retaining a useful server-side cause', () => {
  const message = sanitizeErrorMessage('E11000 duplicate key for mongodb+srv://private-user:private-pass@cluster.example/db token=private-token');
  assert.match(message, /E11000 duplicate key/);
  assert.match(message, /\[MongoDB URI redacted\]/);
  assert.match(message, /token=\[redacted\]/);
  assert.doesNotMatch(message, /private-user|private-pass|private-token/);
});
