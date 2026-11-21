import mongoose from 'mongoose';
import { assertMissingRoomInventoryState, ensureRoomInventory, readRoomInventoryState } from '../src/services/roomInventory.js';

// This script intentionally does not load .env or fall back to application credentials.
// It is for an existing database whose inventory collections are all empty while
// unrelated records (for example users and payment settings) may already exist.
const database = process.argv.find(value => value.startsWith('--database='))?.slice(11);
const confirmedDatabase = process.argv.find(value => value.startsWith('--confirm-database='))?.slice('--confirm-database='.length);
const dryRun = process.argv.includes('--dry-run');
const confirmedMissingInventory = process.argv.includes('--confirm-missing-inventory');
const uri = process.env.INVENTORY_INITIALIZATION_URI;

function validateArguments() {
  if (!uri || !database || !confirmedDatabase || database !== confirmedDatabase || ['admin', 'local', 'config'].includes(database)) {
    throw new Error('Provide INVENTORY_INITIALIZATION_URI, --database=<selected database>, and matching --confirm-database=<selected database>.');
  }
  if (!dryRun && !confirmedMissingInventory) {
    throw new Error('Add --confirm-missing-inventory to authorize inventory writes, or use --dry-run for a read-only preflight.');
  }
}

try {
  validateArguments();
  await mongoose.connect(uri, {
    dbName: database,
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 10000
  });
  const connectedDatabase = mongoose.connection.db?.databaseName || mongoose.connection.name;
  if (connectedDatabase !== database) throw new Error('Connected database does not match the explicitly selected database; refusing to initialize.');

  const before = await readRoomInventoryState();
  assertMissingRoomInventoryState(before);
  console.info(`[inventory-initialize] Verified ${database}: all inventory collections and allocations are empty.`);
  if (dryRun) {
    console.info('[inventory-initialize] Dry run complete; no database writes were performed.');
  } else {
    await ensureRoomInventory();
    const after = await readRoomInventoryState();
    if (after.rooms !== 1900 || after.villas !== 10 || after.wardenRooms !== 10 || after.hostels !== 2 || after.allocations !== 0) {
      throw new Error('Initialization completed with unexpected inventory counts; inspect the selected database before retrying.');
    }
    console.info('[inventory-initialize] Added 2 hostels, 10 villas, 1900 student rooms, and 10 separate warden rooms. Existing allocations remain unchanged.');
  }
} catch (error) {
  console.error('[inventory-initialize] Initialization did not complete.', {
    reason: error.message?.startsWith('Provide ') || error.message?.startsWith('Add ') || error.message?.startsWith('Connected ') || error.message?.startsWith('Room inventory') || error.message?.startsWith('Initialization')
      ? error.message
      : 'Inspect the selected database and operator authorization; no deployment database should be used.'
  });
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
