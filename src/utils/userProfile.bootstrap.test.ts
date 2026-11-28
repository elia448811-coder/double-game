import { beforeEach, expect, it, vi } from 'vitest';
import { ensureUserProfile } from './userProfile';

const fixture = vi.hoisted(() => ({
  data: undefined as Record<string, unknown> | undefined,
  setDoc: vi.fn(),
}));
vi.mock('./accountStorage', () => ({ currentAccount: () => 'profile-owner', accountLocal: { setItem() {} } }));
vi.mock('../lib/firebase', () => ({ isFirebaseConfigured: () => true,
  getFirebaseAuth: async () => ({ currentUser: { uid: 'profile-owner', email: 'owner@example.test' } }),
  getFirestoreDb: async () => ({}) }));
vi.mock('./storage', () => ({ loadSettings: () => ({ playerOneName: 'Owner', playerTwoName: 'Partner' }) }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  getDoc: async () => ({ exists: () => !!fixture.data, get: (key: string) => fixture.data?.[key], data: () => fixture.data }),
  setDoc: fixture.setDoc,
  serverTimestamp: () => 1,
}));
beforeEach(() => { fixture.data = undefined; fixture.setDoc.mockClear(); });

it('creates only the pending root on first login', async () => {
  expect((await ensureUserProfile())?.uid).toBe('profile-owner');
  expect(fixture.setDoc).toHaveBeenCalledTimes(1);
  expect(fixture.setDoc).toHaveBeenCalledWith('users/profile-owner', expect.objectContaining({ approved: false, banned: false }), { merge: true });
});

it('reads pending, banned and older profiles without attempting cloud writes during sign-in', async () => {
  for (const state of [{ approved: false }, { approved: true, banned: true }, {}, { approved: true, banned: null }]) {
    fixture.data = state;
    expect((await ensureUserProfile())?.uid).toBe('profile-owner');
  }
  expect(fixture.setDoc).not.toHaveBeenCalled();
});

it('refreshes the root and legacy profile for approved users', async () => {
  fixture.data = { approved: true };
  await ensureUserProfile();
  expect(fixture.setDoc.mock.calls.map(([path]) => path)).toEqual(['users/profile-owner', 'users/profile-owner/meta/profile']);
});
