import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectMongoUri, sanitizeMongoErrorMessage } from '../src/config/database.js';

test('MongoDB URI inspection reports configuration without exposing credentials', () => {
  const uri = 'mongodb+srv://test-user:test-password@cluster.example.mongodb.net/hostel?retryWrites=true';
  const result = inspectMongoUri(uri);
  assert.deepEqual(result, {
    configured: true,
    valid: true,
    scheme: 'mongodb+srv:',
    hostConfigured: true,
    databaseConfigured: true,
    usernameConfigured: true,
    passwordConfigured: true
  });
  assert.equal(JSON.stringify(result).includes('test-password'), false);
  const defaultDatabaseUri = 'mongodb+srv://user:password@cluster.example.mongodb.net/?retryWrites=true';
  assert.equal(inspectMongoUri(defaultDatabaseUri).databaseConfigured, false);
  assert.equal(inspectMongoUri(defaultDatabaseUri.replace('.net/?', '.net/seusl_hostel/?')).databaseConfigured, true);
  assert.equal(inspectMongoUri('').configured, false);
  assert.equal(inspectMongoUri('https://example.com').valid, false);
});

test('MongoDB connection error messages redact credentials and URIs', () => {
  const message = sanitizeMongoErrorMessage(
    'Failed mongodb+srv://test-user:test-password@cluster.example.mongodb.net/host?authSource=admin password=another-secret'
  );
  assert.equal(message.includes('test-user'), false);
  assert.equal(message.includes('test-password'), false);
  assert.equal(message.includes('another-secret'), false);
  assert.match(message, /\[MongoDB URI redacted\]/);
  assert.match(message, /password=\[redacted\]/);
});
