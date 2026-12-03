import { randomBytes } from 'node:crypto';
import { mkdir, open } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { connectToDatabase } from '../src/lib/db.ts';

const apply = process.argv.includes('--apply');
const connection = await connectToDatabase();
try {
  const users = connection.collection('users');
  const groups = connection.collection('clientgroups');
  const facilities = connection.collection('facilities');
  const [accounts, companies] = await Promise.all([
    users.find({}, { projection: { email: 1, role: 1, clientGroupId: 1 } }).toArray(),
    groups.find({}).sort({ _id: 1 }).toArray(),
  ]);
  const linked = new Set(accounts.filter(({ role }) => role === 'CLIENT').map(({ clientGroupId }) => String(clientGroupId)));
  const emails = new Set(accounts.map(({ email }) => email?.trim().toLowerCase()));
  const missing = companies.filter(({ _id }) => !linked.has(String(_id)));
  console.log(`${accounts.length} login accounts, ${companies.length} companies, ${missing.length} companies without a login.`);

  let created = 0;
  for (const company of missing) {
    const clientGroupId = company._id;
    const contact = company.contactPerson ?? {};
    const contactEmail = contact.email?.trim().toLowerCase() ?? '';
    const useContact = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail) &&
      !/@(?:example\.(?:com|net|org)|[^@]+\.(?:example|invalid|test|localhost))$/.test(contactEmail) &&
      !emails.has(contactEmail);
    const email = useContact ? contactEmail : `client-${clientGroupId}@example.invalid`;
    if (emails.has(email)) throw new Error(`Login email already exists for ${company.code}.`);
    emails.add(email);
    console.log(`${company.code} (${useContact ? 'company contact' : 'generated login'})`);
    if (!apply || await users.findOne({ role: 'CLIENT', clientGroupId }, { projection: { _id: 1 } })) continue;

    const password = randomBytes(24).toString('base64url');
    const [passwordHash, units] = await Promise.all([
      bcrypt.hash(password, 12),
      facilities.find({ clientGroupId, status: { $ne: 'INACTIVE' } }, { projection: { facilityId: 1 } }).toArray(),
    ]);
    const now = new Date();
    const name = [company.managerName, contact.name, company.name]
      .map((value) => value?.trim())
      .find((value) => value && value.toLowerCase() !== 'not provided');
    const account = {
      name,
      email,
      passwordHash,
      role: 'CLIENT',
      status: 'ACTIVE',
      mustChangePassword: true,
      clientGroupId,
      clientGroupIds: [],
      authorizedFacilityIds: units.map(({ facilityId }) => facilityId.trim().toUpperCase()),
      createdAt: now,
      updatedAt: now,
    };
    const directory = '.data/seeded-client-logins';
    await mkdir(directory, { recursive: true });
    // Save the password before inserting the account so it is available after an interrupted run.
    const file = await open(`${directory}/${clientGroupId}-${randomBytes(6).toString('hex')}.json`, 'wx', 0o600);
    try {
      await file.writeFile(JSON.stringify({ company: company.name, email, password }, null, 2) + '\n');
      await file.sync();
    } finally {
      await file.close();
    }
    const result = await users.updateOne(
      { role: 'CLIENT', clientGroupId },
      { $setOnInsert: account },
      { upsert: true },
    );
    if (!result.upsertedCount) continue;
    const saved = await users.findOne({ _id: result.upsertedId });
    if (saved?.status !== 'ACTIVE' || !saved.mustChangePassword || !(await bcrypt.compare(password, saved.passwordHash))) {
      throw new Error(`Could not verify the new login for ${company.code}.`);
    }
    created++;
  }
  if (apply) console.log(`Verified ${created} new active logins. Credentials are in .data/seeded-client-logins/.`);
} finally {
  await connection.close();
}
