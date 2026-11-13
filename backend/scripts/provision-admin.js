import 'dotenv/config';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import User from '../src/models/User.js';

const required = ['MONGODB_URI', 'ADMIN_NAME', 'ADMIN_REGISTRATION_NUMBER', 'ADMIN_EMAIL', 'ADMIN_PASSWORD'];
const missing = required.filter(key => !process.env[key]);
if (missing.length) {
  console.error(`Provisioning stopped. Configure required environment variables: ${missing.join(', ')}`);
  process.exit(1);
}
if (Buffer.byteLength(process.env.ADMIN_PASSWORD, 'utf8') < 16 || Buffer.byteLength(process.env.ADMIN_PASSWORD, 'utf8') > 72) {
  console.error('Provisioning stopped. ADMIN_PASSWORD must be 16–72 UTF-8 bytes for bcrypt.');
  process.exit(1);
}
if (process.env.ADMIN_RECOVERY_KEY && (Buffer.byteLength(process.env.ADMIN_RECOVERY_KEY, 'utf8') < 32 || Buffer.byteLength(process.env.ADMIN_RECOVERY_KEY, 'utf8') > 72)) {
  console.error('Provisioning stopped. ADMIN_RECOVERY_KEY must be 32–72 UTF-8 bytes for bcrypt.');
  process.exit(1);
}

try {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  const passwordHash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 12);
  const adminRecoveryKeyHash = process.env.ADMIN_RECOVERY_KEY
    ? await bcrypt.hash(process.env.ADMIN_RECOVERY_KEY, 12)
    : undefined;
  const registrationNumber = process.env.ADMIN_REGISTRATION_NUMBER.trim().toUpperCase();
  const email = process.env.ADMIN_EMAIL.trim().toLowerCase();
  const result = await User.updateOne(
    { role: 'admin', registrationNumber },
    {
      ...(adminRecoveryKeyHash ? { $set: { adminRecoveryKeyHash } } : {}),
      $setOnInsert: {
        fullName: process.env.ADMIN_NAME.trim(),
        registrationNumber,
        email,
        phone: process.env.ADMIN_PHONE || 'Not provided',
        address: process.env.ADMIN_ADDRESS || 'Not provided',
        role: 'admin',
        status: 'Approved',
        isActive: true,
        passwordHash
      }
    },
    { upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );
  if (result.upsertedCount) console.info('Provisioned administrator account.');
  else console.info(adminRecoveryKeyHash
    ? 'Administrator account already exists; its provisioned recovery key was updated.'
    : 'Administrator account already exists; it was left unchanged.');
} catch (error) {
  if (error?.code === 11000) {
    console.error('Provisioning stopped. The registration number or email is already assigned to another account.');
  } else {
    console.error('Administrator provisioning failed. Check environment configuration and database access.');
  }
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
