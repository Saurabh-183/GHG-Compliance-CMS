import { NextRequest, NextResponse } from 'next/server';
import { getConsultantScope } from '@/lib/consultantAssignments';
import { connectToDatabase, isMongoObjectId, isMongoUnavailableError } from '@/lib/db';
import { ClientGroupModel } from '@/models/ClientGroup';
import { getSessionFromRequest } from '@/lib/auth';
import { formatClientGroupDisplayName } from '@/lib/clientGroupDisplay';
import { UserModel } from '@/models/User';

export async function GET(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ authenticated: false, user: null }, { status: 200 });
  }

  try {
    await connectToDatabase();
    const user = isMongoObjectId(session.userId)
      ? await UserModel.findById(session.userId).lean()
      : null;
    if (user) {
      const userStatus = String(user.status || 'ACTIVE').trim().toUpperCase();
      if (userStatus !== 'ACTIVE') {
        const response = NextResponse.json(
          {
            authenticated: false,
            user: null,
            error: 'This account has been disabled. Please contact your administrator.',
          },
          { status: 403 }
        );
        response.cookies.set('cc_auth_token', '', {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          path: '/',
          maxAge: 0,
        });
        return response;
      }

      const clientGroupId = user.clientGroupId ? user.clientGroupId.toString() : undefined;
      let clientGroupCode: string | undefined;
      let clientGroupName: string | undefined;
      if (user.clientGroupId) {
        const group = await ClientGroupModel.findById(user.clientGroupId).select('name code').lean();
        clientGroupName = group?.name;
        clientGroupCode = group?.code;
      }
      const clientGroupDisplayName = formatClientGroupDisplayName({
        clientGroupName,
        clientGroupId,
        clientGroupCode,
      });
      const consultantScope = user.role === 'CONSULTANT' ? await getConsultantScope(String(user._id)) : undefined;
      return NextResponse.json({
        authenticated: true,
        user: {
          _id: user._id.toString(),
          name: user.name,
          email: user.email,
          role: user.role,
          designation: user.designation,
          avatarUrl: user.avatarUrl,
          clientGroupId,
          clientGroupName: clientGroupDisplayName,
          clientGroupIds: consultantScope?.clientGroupIds ?? (user.clientGroupIds || []).map((id) => id.toString()),
          authorizedFacilityIds: consultantScope?.authorizedFacilityIds ?? user.authorizedFacilityIds,
        },
      });
    }
  } catch (error) {
    if (!isMongoUnavailableError(error)) {
      console.warn('DB lookup in /api/auth/me skipped:', error);
    }
  }

  if (isMongoObjectId(session.userId)) {
    const response = NextResponse.json({ authenticated: false, user: null, error: 'Account not found.' }, { status: 401 });
    response.cookies.set('cc_auth_token', '', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
    return response;
  }

  // Gracefully fallback to the verified JWT session payload
  return NextResponse.json({
    authenticated: true,
    user: {
      _id: session.userId,
      name: session.name,
      email: session.email,
      role: session.role,
      designation:
        session.role === 'ADMIN'
          ? 'Principal Compliance Architect'
          : session.role === 'CONSULTANT'
          ? 'Senior Energy & Carbon Compliance Lead'
          : 'Head of Regulatory Affairs & Sustainability',
      avatarUrl:
        session.role === 'ADMIN'
          ? 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100&h=100&fit=crop&crop=faces'
          : session.role === 'CONSULTANT'
          ? 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=100&h=100&fit=crop&crop=faces'
          : 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=100&h=100&fit=crop&crop=faces',
      clientGroupId: session.clientGroupId,
      clientGroupName: formatClientGroupDisplayName({ clientGroupId: session.clientGroupId }),
      authorizedFacilityIds: session.authorizedFacilityIds,
    },
  });
}
