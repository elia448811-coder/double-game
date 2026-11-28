import { beforeEach, expect, it, vi } from 'vitest';
import { subscribeRoomEvents } from './coupleRoom';

type Change = { type: string; doc: { id: string; data: () => Record<string, unknown> } };
const db = vi.hoisted(() => ({
  where: vi.fn(), limit: vi.fn(), stop: vi.fn(),
  next: undefined as ((value: { docChanges: () => Change[] }) => void) | undefined,
}));
vi.mock('../lib/firebase', () => ({ isFirebaseConfigured: () => true, getFirestoreDb: async () => ({}) }));
vi.mock('firebase/firestore', () => ({
  collection: () => ({}), query: () => ({}), orderBy: () => ({}), where: db.where, limitToLast: db.limit,
  onSnapshot: (_query: unknown, next: typeof db.next) => { db.next = next; return db.stop; },
}));

beforeEach(() => { vi.clearAllMocks(); db.next = undefined; });
it('subscribes after the supplied version and accepts only validated events before advancing the cursor', async () => {
  const accept = vi.fn();
  const stop = subscribeRoomEvents('room-1', 3, accept);
  await vi.waitFor(() => expect(db.next).toBeDefined());
  expect(db.where).toHaveBeenCalledWith('version', '>', 3);
  expect(db.limit).toHaveBeenCalledWith(32);
  const change = (version: number, extra: Record<string, unknown> = {}): Change => ({
    type: 'added', doc: { id: 'event-' + version, data: () => ({
      version, createdBy: 'owner', createdAtMs: 1000, type: 'GAME_STARTED', payload: {}, ...extra,
    }) },
  });
  db.next!({ docChanges: () => [change(50, { createdBy: [] }), change(49, { createdAtMs: '123' }),
    change(48, { payload: { unexpected: 1 } }), change(4), change(4)] });
  expect(accept).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ version: 4 }));
  stop(); expect(db.stop).toHaveBeenCalledOnce();
});
