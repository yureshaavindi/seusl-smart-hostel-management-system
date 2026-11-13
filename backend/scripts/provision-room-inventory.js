import mongoose from 'mongoose';
import Hostel from '../src/models/Hostel.js';
import HostelVilla from '../src/models/HostelVilla.js';
import HostelRoom from '../src/models/HostelRoom.js';
import WardenRoom from '../src/models/WardenRoom.js';
import Allocation from '../src/models/Allocation.js';
import { ensureRoomInventory } from '../src/services/roomInventory.js';

// Intentionally does not load .env or default to the application's database.
// Run only with explicit operator authorization, against an offline empty DB.
const database = process.argv.find(value => value.startsWith('--database='))?.slice(11);
try {
  if (!process.argv.includes('--confirm-empty-database') || !database || ['admin', 'local', 'config'].includes(database) || !process.env.INVENTORY_PROVISION_URI) {
    throw new Error('Provide INVENTORY_PROVISION_URI, --database=<new-database>, and --confirm-empty-database.');
  }
  await mongoose.connect(process.env.INVENTORY_PROVISION_URI, {
    dbName: database, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000
  });
  if (mongoose.connection.name !== database) throw new Error('Unexpected database; refusing to provision.');
  const collections = await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray();
  for (const collection of collections) {
    if (await mongoose.connection.db.collection(collection.name).findOne({}, { projection: { _id: 1 } })) {
      throw new Error('Database contains existing records. Provisioning refused; use a new empty database.');
    }
  }
  for (const model of [Hostel, HostelVilla, HostelRoom, WardenRoom, Allocation]) {
    await model.createCollection();
    await model.createIndexes();
  }
  await ensureRoomInventory();
  console.info('Empty database provisioned: 2 hostels, 10 villas, 1900 student rooms, 6850 student beds, 10 separate warden rooms.');
} catch (error) {
  // Do not print a connection error or URI that could contain credentials.
  console.error('[inventory-provision] Provisioning did not complete.', {
    reason: ['Provide ', 'Unexpected database', 'Database contains'].some(prefix => error.message?.startsWith(prefix))
      ? error.message : 'Inspect the selected empty test/setup database before retrying; no existing deployment should be used.'
  });
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
