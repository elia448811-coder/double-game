import { getFirebaseAuth, isFirebaseConfigured } from '../lib/firebase';
import identity from '../../shared/admin-identity.json' with { type: 'json' };

/** The address is a login identifier. Authorization uses the pinned UID. */
export const SOLE_ADMIN_EMAIL = identity.email;

export function getSoleAdminUid(): string {
  return identity.uid;
}

export function isSoleAdminUid(uid: string | null | undefined): boolean {
  return Boolean(uid && uid === getSoleAdminUid());
}

export function isSoleAdminEmail(email: string | null | undefined): boolean {
  return (email ?? '').trim().toLowerCase() === SOLE_ADMIN_EMAIL;
}

export async function getCurrentAuthIdentity(): Promise<{ uid: string; email: string | null } | null> {
  if (!isFirebaseConfigured()) return null;
  const auth = await getFirebaseAuth();
  const user = auth?.currentUser;
  if (!user || user.isAnonymous) return null;
  return { uid: user.uid, email: user.email };
}

export async function getCurrentUid(): Promise<string | null> {
  const id = await getCurrentAuthIdentity();
  return id?.uid ?? null;
}

export async function isCurrentUserAdmin(): Promise<boolean> {
  const id = await getCurrentAuthIdentity();
  return isSoleAdminUid(id?.uid);
}

/**
 * Call before every admin write. Uses Firebase Auth session
 * (UID from token, verified again by Firestore rules).
 */
export async function assertAdmin(): Promise<string> {
  const id = await getCurrentAuthIdentity();
  if (!id || !isSoleAdminUid(id.uid)) {
    throw new Error('אין הרשאת מנהל — הבקשה נדחתה.');
  }
  return id.uid;
}

export async function ensureAdminBootstrap(): Promise<boolean> {
  return isCurrentUserAdmin();
}
