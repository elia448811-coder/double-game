import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import handler from '../api/room-retention.js';

const sweep = vi.hoisted(() => vi.fn());
vi.mock('../api/_lib/firebase-admin.js', () => ({ getServerFirebaseApp: () => ({}), getServerFirestore: () => ({}) }));
vi.mock('../api/_lib/room-retention.js', () => ({ sweepRoomRetention: sweep }));
const invoke = async (authorization, method = 'GET', url = '/api/room-retention') => {
  const res = { statusCode: 0, setHeader() {}, end: vi.fn() };
  await handler({ method, url, headers: { authorization } }, res);
  return res.statusCode;
};
beforeEach(() => { vi.resetAllMocks(); vi.stubEnv('CRON_SECRET', ''); });
afterEach(() => vi.unstubAllEnvs());

it('requires the configured scheduler credential before invoking cleanup', async () => {
  expect(await invoke(undefined)).toBe(503);
  const schedulerFixture = 'synthetic-fixture'.repeat(2);
  vi.stubEnv('CRON_SECRET', schedulerFixture);
  expect(await invoke(undefined)).toBe(401);
  expect(await invoke('Bearer invalid')).toBe(401);
  expect(await invoke('Bearer ' + schedulerFixture, 'POST')).toBe(405);
  expect(sweep).not.toHaveBeenCalled();
  sweep.mockResolvedValue({});
  expect(await invoke('Bearer ' + schedulerFixture)).toBe(200);
  expect(sweep).toHaveBeenCalledExactlyOnceWith({}, { apply: true });
  expect(await invoke('Bearer ' + schedulerFixture, 'GET', '/api/room-retention?dryRun=1')).toBe(200);
  expect(sweep).toHaveBeenLastCalledWith({}, { apply: false });
});
