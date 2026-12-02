import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifyToken } from '@/lib/auth';
import { connectToDatabase } from '@/lib/db';
import { ClientGroupModel } from '@/models/ClientGroup';
import { UserModel } from '@/models/User';
import { AssignmentTable } from './AssignmentTable';

async function loadAssignments() {
  await connectToDatabase();
  const [companies, consultants] = await Promise.all([
    ClientGroupModel.find().select('name code assignedConsultantId').sort({ name: 1, code: 1 }).lean(),
    UserModel.find({ role: 'CONSULTANT' }).select('name email status').sort({ name: 1 }).lean(),
  ]);
  return {
    companies: companies.map((company) => ({
      id: String(company._id),
      name: company.name,
      code: company.code,
      assignedConsultantId: company.assignedConsultantId?.toString() || '',
    })),
    consultants: consultants.map((consultant) => ({
      id: String(consultant._id),
      name: consultant.name,
      email: consultant.email,
      active: consultant.status !== 'DISABLED' && consultant.status !== 'LOCKED',
    })),
  };
}

export default async function ConsultantAssignmentsPage() {
  const token = (await cookies()).get('cc_auth_token')?.value;
  const session = token ? verifyToken(token) : null;
  if (!session) redirect('/login?redirect=%2Fadmin%2Fusers%2Fconsultant-assignments');
  if (session.role !== 'ADMIN') redirect(session.role === 'CLIENT' ? '/portal' : '/dashboard');

  const data = await loadAssignments().catch((error) => {
    console.error('Unable to load consultant assignments:', error);
    return null;
  });

  return (
    <div className="mx-auto max-w-8xl space-y-5 p-5 sm:p-8">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Consultant Assignments</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Choose one consultant per client company. Saving an assignment transfers access to all its facilities.
        </p>
      </header>
      {data ? <AssignmentTable {...data} /> : (
        <p role="alert" className="rounded-lg border border-rose-200 p-4 text-sm text-rose-700 dark:border-rose-900 dark:text-rose-300">
          Unable to load assignments. Refresh the page to try again.
        </p>
      )}
    </div>
  );
}
