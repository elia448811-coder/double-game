import { beforeEach, expect, it, vi } from 'vitest';
import identity from '../shared/admin-identity.json' with { type: 'json' };
import handler from '../api/accounts.js';

const { auth, db, records } = vi.hoisted(() => {
  const records = new Map<string, Record<string, unknown>>();
  const get = async (ref: string) => ({ exists: records.has(ref), data: () => records.get(ref) });
  const tx = {
    get: async (ref: { path: string }) => get(ref.path),
    set: (ref: { path: string }, value: Record<string, unknown>) => records.set(ref.path, value),
  };
  const db = {
    doc: (path: string) => ({ path, get: () => get(path), set: async (value: Record<string, unknown>) => records.set(path, value) }),
    runTransaction: (f: (transaction: typeof tx) => Promise<void>) => f(tx),
  };
  const auth = { verifyIdToken: vi.fn(), createUser: vi.fn(), deleteUser: vi.fn() };
  return { auth, db, records };
});
vi.mock('firebase-admin/auth', () => ({ getAuth: () => auth }));
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => db }));
vi.mock('../api/_lib/firebase-admin.js', () => ({ getServerFirebaseApp: () => ({}), getServerFirestore: () => db }));

const input = { username: 'Test_User', password: 'x'.repeat(12) };
async function request(body: unknown = input, authorization?: string) {
  const req = { method: 'POST', headers: authorization ? { authorization } : {}, body, socket: { remoteAddress: '127.0.0.1' } };
  const res = { statusCode: 0, body: {}, setHeader() {}, end(raw: string) { this.body = JSON.parse(raw); } };
  await handler(req, res);
  return res;
}
beforeEach(() => {
  records.clear();
  vi.resetAllMocks();
  vi.stubEnv('VERCEL', '0');
  auth.createUser.mockResolvedValue({ uid: 'created-uid' });
});

it('creates a pending public account with absent or enabled configuration', async () => {
  for (const config of [undefined, {}, { registrationEnabled: true }]) {
    if (config) records.set('config/app', config);
    expect((await request()).statusCode).toBe(201);
  }
  expect(auth.createUser).toHaveBeenCalledWith({ email: '746573745f75736572@users.couplespin.app', password: input.password, displayName: 'test_user' });
  expect(records.get('users/created-uid')).toMatchObject({ approved: false, banned: false });
});

it('refuses closed and malformed settings before creating a Firebase identity', async () => {
  for (const value of [false, 'true', null]) {
    records.set('config/app', { registrationEnabled: value });
    expect((await request()).body).toEqual({ error: 'registration_closed' });
  }
  expect(auth.createUser).not.toHaveBeenCalled();
});

it('withdraws a new identity if the administrator closes registration before profile creation', async () => {
  auth.createUser.mockImplementationOnce(async () => {
    records.set('config/app', { registrationEnabled: false });
    return { uid: 'mid-flight' };
  });
  expect((await request()).body).toEqual({ error: 'registration_closed' });
  expect(auth.deleteUser).toHaveBeenCalledWith('mid-flight');
  expect(records.get('users/mid-flight')).toBeUndefined();
});

it('requires a verified administrator UID for managed accounts and approvals', async () => {
  records.set('config/app', { registrationEnabled: false });
  expect((await request({ ...input, approved: true })).statusCode).toBe(403);
  auth.verifyIdToken.mockResolvedValue({ uid: 'other', email: identity.email });
  expect((await request(input, 'Bearer synthetic')).statusCode).toBe(403);
  expect(auth.createUser).not.toHaveBeenCalled();
  auth.verifyIdToken.mockResolvedValue({ uid: identity.uid, firebase: { sign_in_provider: 'password' } });
  for (const approved of [true, false]) {
    expect((await request({ ...input, approved }, 'Bearer synthetic')).statusCode).toBe(201);
    expect(records.get('users/created-uid')).toMatchObject({ uid: 'created-uid', approved });
  }
  expect(auth.verifyIdToken).toHaveBeenCalledWith('synthetic', true);
});

it('reserves real email addresses for login and limits public registrations per network', async () => {
  expect((await request({ ...input, username: identity.email })).statusCode).toBe(400);
  for (let attempt = 0; attempt < 12; attempt++) expect((await request()).statusCode).toBe(201);
  expect((await request()).statusCode).toBe(429);
  expect(auth.createUser).toHaveBeenCalledTimes(12);
});
