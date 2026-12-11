import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

// Verify Firebase ID tokens directly with Google's published Secure Token keys.
// This avoids firebase-admin/auth -> jwks-rsa's CommonJS require of ESM jose,
// which was crashing every Vercel function on the deployed Node runtime.
const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID ||
  process.env.GCLOUD_PROJECT ||
  'thermocool-showroom-abuj-6ba1f';

const issuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
const firebaseKeys = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

export type VerifiedFirebaseUser = JWTPayload & {
  uid: string;
  email?: string;
  email_verified?: boolean;
};

export async function verifyIdToken(token: string): Promise<VerifiedFirebaseUser> {
  if (!token) throw Object.assign(new Error('Please sign in again.'), { status: 401 });
  try {
    const { payload } = await jwtVerify(token, firebaseKeys, {
      issuer,
      audience: FIREBASE_PROJECT_ID,
      algorithms: ['RS256']
    });
    if (typeof payload.sub !== 'string' || !payload.sub) {
      throw new Error('Firebase token is missing its user ID.');
    }
    return { ...payload, uid: payload.sub } as VerifiedFirebaseUser;
  } catch {
    throw Object.assign(
      new Error('Your sign-in session is invalid or expired. Please sign in again.'),
      { status: 401 }
    );
  }
}

export const ADMIN_EMAIL = 'edushineschineduokonkwo@gmail.com';
export function requireAdmin(user: VerifiedFirebaseUser): void {
  if (String(user.email || '').toLowerCase() !== ADMIN_EMAIL) {
    throw Object.assign(new Error('Administrator privileges required.'), { status: 403 });
  }
}
