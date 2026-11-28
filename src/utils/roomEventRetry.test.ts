import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { appendRoomEvent } from './coupleRoom';

const getIdToken = vi.hoisted(() => vi.fn(async () => 'test-user-id-token'));
vi.mock('../lib/firebase', () => ({
  isFirebaseConfigured: () => true,
  getFirebaseAuth: async () => ({ authStateReady: async () => {}, currentUser: { uid: 'host', email: 'qa@example.test', getIdToken } }),
}));
const request = vi.fn();

describe('room event submission', () => {
  beforeEach(() => { request.mockReset(); vi.stubGlobal('fetch', request); });
  afterEach(() => vi.unstubAllGlobals());

  it('reuses the same event ID when the response to a committed transaction is lost', async () => {
    request.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(Response.json({ ok: true, version: 2 }));
    expect(await appendRoomEvent('qa-room', 'PLAYER_READY')).toEqual({ ok: true, version: 2 });
    expect(request).toHaveBeenCalledTimes(2);
    const [url, first] = request.mock.calls[0]!;
    expect(url).toBe('/api/rooms');
    expect(first.headers.Authorization).toBe('Bearer test-user-id-token');
    expect(first.body).toBe(request.mock.calls[1]![1].body);
    expect(JSON.parse(first.body)).toMatchObject({ action: 'event', roomId: 'qa-room', type: 'PLAYER_READY' });
  });

  it('preserves the server denial without retrying', async () => {
    request.mockResolvedValue(Response.json({ ok: false, error: 'permission_denied' }, { status: 403 }));
    expect(await appendRoomEvent('qa-room', 'PLAYER_READY')).toEqual({ ok: false, error: 'permission_denied' });
    expect(request).toHaveBeenCalledOnce();
  });

  it('enforces the byte limit for non-ASCII text', async () => {
    expect((await appendRoomEvent('qa-room', 'GAME_SNAPSHOT', { text: 'א'.repeat(61_000) })).ok).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
});
