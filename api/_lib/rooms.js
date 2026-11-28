import { createHash, randomInt, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import adminIdentity from '../../shared/admin-identity.json' with { type: 'json' };
import { FieldValue } from 'firebase-admin/firestore';
import { exactKeys, isValidRoomEventPayload, MAX_PAYLOAD_BYTES } from '../../shared/room-event.mjs';
export { MAX_PAYLOAD_BYTES };

const ROOM_TTL_MS = 2 * 60 * 60_000;
const ADMISSION_WINDOW_MS = 5 * 60_000;

export class RoomError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}

function checkAccount(profile, identity) {
  const banned = profile.get('banned');
  if (identity.uid !== adminIdentity.uid
      && (profile.get('approved') !== true || (banned !== undefined && banned !== false))) {
    throw new RoomError(403, 'permission_denied');
  }
}

function keyFor(kind, value) {
  return createHash('sha256').update(kind + ':' + value).digest('hex');
}

// Commit the budget before resolving the code, including misses and full rooms.
export async function consumeAdmission(db, identity, network) {
  const limits = db.collection('roomAdmissionLimits');
  const refs = [limits.doc(keyFor('account', identity.uid)), limits.doc(keyFor('network', network))];
  const maximum = [10, 30];
  return db.runTransaction(async (tx) => {
    const [user, ...buckets] = await tx.getAll(db.collection('users').doc(identity.uid), ...refs);
    checkAccount(user, identity);
    const now = Date.now();
    const next = buckets.map((snapshot) => {
      const end = snapshot.get('untilMs');
      if (!(end > now)) return { count: 1, untilMs: now + ADMISSION_WINDOW_MS };
      return { count: snapshot.get('count') + 1, untilMs: end };
    });
    if (next.some((bucket, i) => !Number.isSafeInteger(bucket.count) || bucket.count > maximum[i])) {
      throw new RoomError(429, 'join_rate_limited');
    }
    next.forEach((bucket, i) => tx.set(refs[i], bucket));
  });
}

function validName(value, max) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

const validRoomId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
const noRoom = () => new RoomError(404, 'room_not_found');

export function validRoomRequest(body) {
  if (!body || typeof body !== 'object') return false;
  if (body.action === 'create') return exactKeys(body, ['action', 'name', 'eveningTitle'])
    && validName(body.name, 32) && typeof body.eveningTitle === 'string' && body.eveningTitle.length <= 64;
  if (body.action === 'join') return exactKeys(body, ['action', 'code', 'name'])
    && typeof body.code === 'string' && /^[0-9]{8}$/.test(body.code) && validName(body.name, 32);
  if (body.action === 'close') return exactKeys(body, ['action', 'roomId']) && validRoomId(body.roomId);
  if (body.action !== 'event' || !exactKeys(body, ['action', 'roomId', 'eventId', 'type', 'payload'])
      || !validRoomId(body.roomId) || typeof body.eventId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.eventId)) return false;
  return isValidRoomEventPayload(body.type, body.payload)
    && Buffer.byteLength(JSON.stringify(body.payload)) <= MAX_PAYLOAD_BYTES;
}

export async function createRoom(db, identity, body) {
  const id = randomUUID();
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = String(randomInt(10_000_000, 100_000_000));
    const newId = await db.runTransaction(async (tx) => {
      const codeRef = db.collection('roomCodes').doc(code);
      const [user, reserved, legacy] = await tx.getAll(db.collection('users').doc(identity.uid), codeRef, db.collection('rooms').doc(code));
      checkAccount(user, identity);
      const now = Date.now();
      if (reserved.get('expiresAtMs') > now || legacy.get('expiresAtMs') > now) return null;
      const expiresAtMs = now + ROOM_TTL_MS;
      tx.create(db.collection('rooms').doc(id), {
        roomId: id, displayCode: code, code, hostUid: identity.uid, partnerUid: null, hostName: body.name,
        partnerName: null, hostReady: false, partnerReady: false, hostLastSeenMs: now, partnerLastSeenMs: 0,
        eveningTitle: body.eveningTitle, status: 'waiting', createdAtMs: now, updatedAtMs: now, expiresAtMs,
        lastEventId: null, updatedBy: identity.uid, updatedAt: FieldValue.serverTimestamp(), version: 0,
      });
      tx.set(codeRef, { roomId: id, displayCode: code, hostUid: identity.uid, createdAtMs: now, expiresAtMs });
      return id;
    });
    if (newId) return newId;
  }
  throw new RoomError(503, 'code_collision');
}

export async function joinRoom(db, identity, body) {
  return db.runTransaction(async (tx) => {
    const [user, invite] = await tx.getAll(db.collection('users').doc(identity.uid), db.collection('roomCodes').doc(body.code));
    checkAccount(user, identity);
    const now = Date.now();
    // Older rooms used the code itself as the document ID.
    const id = invite.exists ? invite.get('roomId') : body.code;
    if (!validRoomId(id) || (invite.exists && !(invite.get('expiresAtMs') > now))) throw noRoom();
    const ref = db.collection('rooms').doc(id);
    const room = (await tx.get(ref)).data();
    if (!room || !(room.expiresAtMs > now) || (room.displayCode ?? room.code ?? id) !== body.code
        || (invite.exists && invite.get('hostUid') !== room.hostUid)) throw noRoom();
    if (room.hostUid === identity.uid || room.partnerUid === identity.uid) return id;
    if (room.partnerUid !== null || room.status !== 'waiting') throw noRoom();
    tx.update(ref, { status: 'lobby', partnerUid: identity.uid, partnerName: body.name, partnerReady: false,
      partnerLastSeenMs: now, updatedAtMs: now, updatedBy: identity.uid, updatedAt: FieldValue.serverTimestamp() });
    return id;
  });
}

function nextStatus(room, role, type, payload) {
  if (role !== 'host' && type !== 'PLAYER_READY') throw new RoomError(403, 'permission_denied');
  if (type === 'PLAYER_READY') {
    if (!['waiting', 'lobby'].includes(room.status)
        || (payload.ready !== undefined && payload.ready !== room[role + 'Ready'])) throw new RoomError(409, 'not_ready');
  } else if (type === 'GAME_STARTED') {
    if (!room.partnerUid || room.hostReady !== true || room.partnerReady !== true
        || !['lobby', 'ended'].includes(room.status)) throw new RoomError(409, 'not_ready');
    return 'playing';
  } else if (type === 'GAME_ENDED' || type === 'TURN_CHANGED' || payload.screen === 'game') {
    if (room.status !== 'playing') throw new RoomError(409, 'not_ready');
    if (type === 'GAME_ENDED') return 'ended';
  }
  return room.status;
}

export async function appendEvent(db, identity, body) {
  const roomRef = db.collection('rooms').doc(body.roomId);
  const eventRef = roomRef.collection('gameEvents').doc(body.eventId);
  return db.runTransaction(async (tx) => {
    const [user, roomSnap, previous] = await tx.getAll(db.collection('users').doc(identity.uid), roomRef, eventRef);
    checkAccount(user, identity);
    const room = roomSnap.data();
    const now = Date.now();
    if (!room || !(room.expiresAtMs > now)) throw noRoom();
    const role = room.hostUid === identity.uid ? 'host' : room.partnerUid === identity.uid ? 'partner' : null;
    if (!role) throw new RoomError(403, 'permission_denied');
    if (previous.exists) {
      if (previous.get('createdBy') !== identity.uid || previous.get('type') !== body.type
          || !isDeepStrictEqual(previous.get('payload'), body.payload)) throw new RoomError(409, 'version_conflict');
      return previous.get('version');
    }
    const status = nextStatus(room, role, body.type, body.payload);
    const budgetKey = role + 'EventBudget';
    const bucket = room[budgetKey];
    const current = bucket?.untilMs > now ? bucket : { count: 0, untilMs: now + 60_000 };
    if (current.count >= (role === 'host' ? 150 : 12)) throw new RoomError(429, 'sync_failed');
    if (!Number.isSafeInteger(room.version) || room.version < 0 || room.version >= Number.MAX_SAFE_INTEGER) {
      throw new RoomError(409, 'version_conflict');
    }
    const version = room.version + 1;
    tx.create(eventRef, { type: body.type, payload: body.payload, createdBy: identity.uid, version, createdAtMs: now,
      createdAt: FieldValue.serverTimestamp(), expiresAtMs: room.expiresAtMs });
    tx.update(roomRef, { status, version, lastEventId: body.eventId, updatedBy: identity.uid,
      updatedAtMs: now, updatedAt: FieldValue.serverTimestamp(), [budgetKey]: { untilMs: current.untilMs, count: current.count + 1 } });
    return version;
  });
}

export async function closeRoom(db, identity, roomId) {
  return db.runTransaction(async (tx) => {
    const ref = db.collection('rooms').doc(roomId);
    const [user, room] = await tx.getAll(db.collection('users').doc(identity.uid), ref);
    checkAccount(user, identity);
    if (!room.exists || room.get('hostUid') !== identity.uid) throw noRoom();
    const code = room.get('displayCode') ?? room.get('code') ?? roomId;
    if (typeof code === 'string' && /^[0-9]{8}$/.test(code)) {
      const inviteRef = db.collection('roomCodes').doc(code);
      const invite = await tx.get(inviteRef);
      if (invite.get('roomId') === roomId && invite.get('hostUid') === identity.uid) tx.delete(inviteRef);
    }
    tx.delete(ref);
  });
}
