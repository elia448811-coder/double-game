import { networkFor } from './_lib/client-network.js';
import { getServerFirebaseApp, getServerFirestore } from './_lib/firebase-admin.js';
import { getAuth } from 'firebase-admin/auth';
import { cors, gameApiOriginAllowed, gameApiOrigins, json, methodNotAllowed } from './_lib/auth.js';
import { appendEvent, closeRoom, consumeAdmission, createRoom, joinRoom, MAX_PAYLOAD_BYTES, RoomError, validRoomRequest } from './_lib/rooms.js';

async function readRequest(req) {
  const max = MAX_PAYLOAD_BYTES + 1024;
  if (Number(req.headers['content-length']) > max) throw new RoomError(413, 'bad_request');
  let value = req.body;
  if (value === undefined) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > max) throw new RoomError(413, 'bad_request');
      chunks.push(Buffer.from(chunk));
    }
    value = Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(value)) value = value.toString('utf8');
  if (Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value)) > max) throw new RoomError(413, 'bad_request');
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { throw new RoomError(400, 'bad_request'); }
  }
  if (!validRoomRequest(value)) throw new RoomError(400, 'bad_request');
  return value;
}

export default async function handler(req, res) {
  const methods = ['POST', 'OPTIONS'];
  const origins = gameApiOrigins();
  const headers = cors(req, methods, origins);
  if (!gameApiOriginAllowed(req, origins)) return json(res, 403, { ok: false, error: 'origin_forbidden' }, headers);
  if (req.method === 'OPTIONS') { res.writeHead(204, headers); return res.end(); }
  if (req.method !== 'POST') return methodNotAllowed(res, methods, headers);

  try {
    const token = /^Bearer ([^\s]{1,8192})$/.exec(req.headers.authorization || '')?.[1];
    if (!token) throw new RoomError(401, 'auth_failed');
    const app = getServerFirebaseApp();
    let identity;
    try { identity = await getAuth(app).verifyIdToken(token, true); }
    catch (error) {
      if (['auth/argument-error', 'auth/invalid-id-token', 'auth/id-token-expired', 'auth/id-token-revoked',
        'auth/user-disabled', 'auth/user-not-found'].includes(error?.code)) throw new RoomError(401, 'auth_failed');
      throw error;
    }
    if (!identity.email || identity.firebase?.sign_in_provider === 'anonymous') throw new RoomError(403, 'permission_denied');
    const body = await readRequest(req);
    const db = getServerFirestore(app);
    if (body.action === 'event') return json(res, 200, { ok: true, version: await appendEvent(db, identity, body) }, headers);
    if (body.action === 'close') {
      await closeRoom(db, identity, body.roomId);
      return json(res, 200, { ok: true }, headers);
    }
    await consumeAdmission(db, identity, networkFor(req));
    const roomId = body.action === 'create' ? await createRoom(db, identity, body) : await joinRoom(db, identity, body);
    return json(res, 200, { ok: true, roomId }, headers);
  } catch (error) {
    const known = error instanceof RoomError;
    return json(res, known ? error.status : 503, { ok: false, error: known ? error.message : 'service_unavailable' }, headers);
  }
}
