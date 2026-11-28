import { json, timingSafeEqual } from './_lib/auth.js';
import { getServerFirebaseApp, getServerFirestore } from './_lib/firebase-admin.js';
import { sweepRoomRetention } from './_lib/room-retention.js';

export default async function handler(req, res) {
  const headers = { 'Cache-Control': 'no-store' };
  if (req.method !== 'GET') return json(res, 405, { ok: false }, { ...headers, Allow: 'GET' });
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return json(res, 503, { ok: false }, headers);
  if (!timingSafeEqual(req.headers.authorization || '', 'Bearer ' + secret)) return json(res, 401, { ok: false }, headers);
  try {
    const dryRun = new URL(req.url || '/', 'http://localhost').searchParams.get('dryRun') === '1';
    const results = await sweepRoomRetention(getServerFirestore(getServerFirebaseApp()), { apply: !dryRun });
    return json(res, 200, { ok: true, results }, headers);
  } catch {
    return json(res, 503, { ok: false }, headers);
  }
}
