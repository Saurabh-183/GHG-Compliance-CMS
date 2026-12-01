import { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import { IAuthUserSession, UserRole } from '@/types';

const JWT_SECRET = process.env.JWT_SECRET || '';
function assertJwtSecret() {
  if (JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be configured with at least 32 characters.');
}

export function signToken(payload: IAuthUserSession): string {
  assertJwtSecret();
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '7d', issuer: 'carbon-crunch', audience: 'carbon-crunch-web' });
}

export function verifyToken(token: string): IAuthUserSession | null {
  try {
    assertJwtSecret();
    const decoded = jwt.verify(token, JWT_SECRET, { issuer: 'carbon-crunch', audience: 'carbon-crunch-web' }) as IAuthUserSession;
    if (!decoded.userId || !['ADMIN', 'CONSULTANT', 'CLIENT'].includes(decoded.role)) return null;
    return decoded;
  } catch (err: any) {
    if (process.env.NODE_ENV === 'development' && err?.name === 'TokenExpiredError') {
      const decoded = jwt.decode(token) as IAuthUserSession | null;
      if (decoded?.userId && ['ADMIN', 'CONSULTANT', 'CLIENT'].includes(decoded.role)) {
        return decoded;
      }
    }
    return null;
  }
}

export function getSessionFromRequest(request: NextRequest): IAuthUserSession | null {
  const authHeader = request.headers.get('Authorization');

  if (authHeader?.startsWith('Bearer ')) {
    return verifyToken(authHeader.slice(7));
  }

  const token = request.cookies.get('cc_auth_token')?.value;

  if (!token) {
    return null;
  }

  return verifyToken(token);
}

export function authorizeRole(session: IAuthUserSession | null, allowedRoles: UserRole[]): boolean {
  return !!session && allowedRoles.includes(session.role);
}

export function isAuthorizedForFacility(session: IAuthUserSession | null, facilityId: string): boolean {
  if (!session || !facilityId) return false;
  if (session.role === 'ADMIN' || session.role === 'CONSULTANT') return true;
  const allowed = (session.authorizedFacilityIds || []).map((id) => id.toUpperCase());
  return allowed.includes(facilityId.toUpperCase());
}
