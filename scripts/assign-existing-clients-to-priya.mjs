import nextEnv from '@next/env';
import mongoose from 'mongoose';

nextEnv.loadEnvConfig(process.cwd());

try {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
  const { connectToDatabase } = await import('../src/lib/db.ts');
  const { db } = await connectToDatabase();
  const consultants = await db.collection('users').find(
    { name: /^Priya Sharma$/i, role: 'CONSULTANT', status: { $nin: ['DISABLED', 'LOCKED'] } },
    { projection: { _id: 1 }, limit: 2 },
  ).toArray();
  if (consultants.length !== 1) throw new Error('Expected exactly one active consultant named Priya Sharma.');

  const { modifiedCount } = await db.collection('clientgroups').updateMany(
    { assignedConsultantId: null },
    { $set: { assignedConsultantId: consultants[0]._id, updatedAt: new Date() } },
  );
  console.log(`Assigned ${modifiedCount} existing client companies to Priya Sharma.`);
  console.log(`Priya assignments: ${await db.collection('clientgroups').countDocuments({ assignedConsultantId: consultants[0]._id })}/${await db.collection('clientgroups').countDocuments()} client companies.`);
} catch (error) {
  console.error('Client assignment backfill failed:', error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
