import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildFinishedGame } from '../src/utils/gameFinish';
import { createTestGameState } from '../src/utils/gameSimulator';
import handler from '../api/rooms.js';
import accounts from '../api/accounts.js';
import { networkFor } from '../api/_lib/client-network.js';
import { RoomError, validRoomRequest } from '../api/_lib/rooms.js';

const backend = vi.hoisted(() => ({
  verify: vi.fn(), admission: vi.fn(), createRoom: vi.fn(), joinRoom: vi.fn(), appendEvent: vi.fn(),
}));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: backend.verify }) }));
vi.mock('firebase-admin/firestore', async (load) => ({ ...await load(), getFirestore: () => ({}) }));
vi.mock('../api/_lib/firebase-admin.js', () => ({ getServerFirebaseApp: () => ({}), getServerFirestore: () => ({}) }));
vi.mock('../api/_lib/rooms.js', async (load) => ({
  ...await load(), consumeAdmission: backend.admission, createRoom: backend.createRoom,
  joinRoom: backend.joinRoom, appendEvent: backend.appendEvent,
}));

const identity = { uid: 'account', email: 'qa@example.test', firebase: { sign_in_provider: 'password' } };
async function call(body, options = {}) {
  const req = { method: 'POST', body, socket: { remoteAddress: '127.0.0.1' }, headers: { authorization: 'Bearer test-token' }, ...options };
  const res = { statusCode: 0, setHeader() {}, end: vi.fn() };
  await handler(req, res);
  return [res.statusCode, JSON.parse(res.end.mock.calls[0][0])];
}

describe('room API', () => {
  beforeEach(() => {
    vi.resetAllMocks(); vi.stubEnv('VERCEL', '');
    backend.verify.mockResolvedValue(identity); backend.joinRoom.mockResolvedValue('example-room');
  });
  afterEach(() => vi.unstubAllEnvs());
  const join = { action: 'join', code: '12345678', name: 'Guest' };

  it('allows preflights from the owned Firebase site on both game APIs', async () => {
    for (const route of [handler, accounts]) {
      const origin = 'https://couple-spin-dd845.web.app';
      const res = { setHeader() {}, writeHead: vi.fn(), end() {} };
      await route({ method: 'OPTIONS', headers: { origin } }, res);
      expect(res.writeHead).toHaveBeenCalledWith(204, expect.objectContaining({ 'Access-Control-Allow-Origin': origin }));
      await route({ method: 'OPTIONS', headers: { origin: 'null' } }, res);
      expect(res.statusCode).toBe(403);
    }
  });

  it('checks Firebase revocation and persistent budgets before resolving the invite', async () => {
    expect(await call(join)).toEqual([200, { ok: true, roomId: 'example-room' }]);
    expect(backend.verify).toHaveBeenCalledWith('test-token', true);
    expect(backend.admission).toHaveBeenCalledWith({}, identity, '127.0.0.1');
    expect(backend.admission.mock.invocationCallOrder[0]).toBeLessThan(backend.joinRoom.mock.invocationCallOrder[0]);
  });

  it('fails closed on missing credentials, a disabled account, budget exhaustion and store outages', async () => {
    expect((await call(join, { headers: {} }))[0]).toBe(401);
    backend.verify.mockRejectedValueOnce(Object.assign(new Error(), { code: 'auth/user-disabled' }));
    expect((await call(join))[0]).toBe(401);
    backend.admission.mockRejectedValueOnce(new RoomError(429, 'join_rate_limited'));
    expect((await call(join))[0]).toBe(429);
    backend.admission.mockRejectedValueOnce(new Error('database unavailable'));
    expect((await call(join))[0]).toBe(503);
    expect(backend.joinRoom).not.toHaveBeenCalled();
  });

  it('validates routes, payload byte lengths and snapshot content from normal gameplay', async () => {
    expect((await call({ ...join, roomId: 'test' }))[0]).toBe(400);
    expect((await call(join, { headers: { origin: 'https://site.invalid' } }))[0]).toBe(403);
    const state = createTestGameState({ screen: 'game' });
    const event = { action: 'event', roomId: 'qa-room', eventId: crypto.randomUUID(), type: 'GAME_SNAPSHOT',
      payload: { gameState: state, screen: 'game', sparkStreak: state.stats.streak } };
    expect(validRoomRequest(event)).toBe(true);
    const done = buildFinishedGame(state, 'tie');
    const finish = { ...event, type: 'GAME_ENDED', payload: { gameState: done, screen: 'end', sparkStreak: done.stats.streak } };
    expect(validRoomRequest(finish)).toBe(true);
    for (const field of [{ winner: null }, { finishEventId: '' }, { currentTask: {} }]) {
      expect(validRoomRequest({ ...finish, payload: { ...finish.payload, gameState: { ...done, ...field } } })).toBe(false);
    }
    for (const screen of ['welcome', 'settings', 'favorites']) {
      expect(validRoomRequest({ ...event, payload: { ...event.payload, screen, gameState: { ...state, screen } } })).toBe(false);
    }
    backend.appendEvent.mockResolvedValue(5);
    expect(await call(event)).toEqual([200, { ok: true, version: 5 }]);
    expect((await call({ ...event, payload: { ...event.payload, screen: 'end' } }))[0]).toBe(400);
    expect((await call({ ...event, payload: { extra: 'א'.repeat(61_000) } }))[0]).toBe(413);
  });

  it('uses the platform network address and groups rotating IPv6 addresses within a /64', () => {
    vi.stubEnv('VERCEL', '1');
    const network = (address) => networkFor({ headers: { 'x-vercel-forwarded-for': address, 'x-forwarded-for': '127.0.0.2' } });
    expect(network('2001:db8::a')).toBe(network('2001:db8::fff0'));
    expect(network('::ffff:192.0.2.17')).toBe(network('192.0.2.17'));
    expect(() => network(undefined)).toThrow();
  });
});
