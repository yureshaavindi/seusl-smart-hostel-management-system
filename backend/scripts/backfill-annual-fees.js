import 'dotenv/config';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import Allocation from '../src/models/Allocation.js';
import User from '../src/models/User.js';
import HostelRoom from '../src/models/HostelRoom.js';
import { configuredAcademicYear, initializeAnnualFeeModels, syncAnnualFeeObligation } from '../src/services/annualFees.js';

async function main() {
  const connected = await connectDatabase();
  if (!connected) throw new Error('MongoDB connection is required to backfill annual fee obligations.');
  await initializeAnnualFeeModels();
  const academicYear = configuredAcademicYear();
  const allocations = await Allocation.find({ status: 'Active', hostelType: { $in: ['male', 'female'] } }).lean();
  let created = 0, updated = 0, skipped = 0;
  for (const allocation of allocations) {
    const [student, room] = await Promise.all([
      User.findOne({ _id: allocation.student, role: 'student' }).select('registrationNumber').lean(),
      HostelRoom.findById(allocation.room).lean()
    ]);
    if (!student || !room || room.roomId !== allocation.roomId || room.hostelType !== allocation.hostelType) {
      skipped += 1;
      continue;
    }
    const result = await syncAnnualFeeObligation({ student, allocation, room, academicYear });
    if (result.created) created += 1;
    else updated += 1;
  }
  console.info(JSON.stringify({ success: true, academicYear, activeAllocationsScanned: allocations.length, created, updated, skipped }));
}

try {
  await main();
} catch (error) {
  console.error('[fee-backfill] Annual fee backfill failed.', { errorName: error?.name, code: error?.code });
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
