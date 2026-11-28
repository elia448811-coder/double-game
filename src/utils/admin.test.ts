import { expect, it, vi } from 'vitest';
import { assertAdmin, getSoleAdminUid, isCurrentUserAdmin, SOLE_ADMIN_EMAIL } from './admin';

const session = vi.hoisted(() => ({ currentUser: { uid: '', email: '', isAnonymous: false } }));
vi.mock('../lib/firebase', () => ({ getFirebaseAuth: async () => session, isFirebaseConfigured: () => true }));

it('only grants administrator authority to the pre-provisioned UID', async () => {
  session.currentUser = { uid: 'different-account', email: SOLE_ADMIN_EMAIL, isAnonymous: false };
  expect(await isCurrentUserAdmin()).toBe(false);
  await expect(assertAdmin()).rejects.toThrow();
  session.currentUser = { uid: getSoleAdminUid(), email: 'updated@example.test', isAnonymous: false };
  expect(await isCurrentUserAdmin()).toBe(true);
  expect(await assertAdmin()).toBe(getSoleAdminUid());
});
