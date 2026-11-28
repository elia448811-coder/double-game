import { createHash } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import identity from '../shared/admin-identity.json' with { type: 'json' };
import { isValidUsername, normalizeUsername, usernameToEmail } from '../shared/usernames.mjs';
import { cors, gameApiOriginAllowed, gameApiOrigins, json, methodNotAllowed, readBody, MAX_BODY_BYTES } from './_lib/auth.js';
import { networkFor } from './_lib/client-network.js';
import { getServerFirebaseApp, getServerFirestore } from './_lib/firebase-admin.js';

class RegistrationError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}

async function checkRegistrationOpen(tx, db) {
  const config = (await tx.get(db.doc('config/app'))).data();
  if (config && 'registrationEnabled' in config && config.registrationEnabled !== true) {
    throw new RegistrationError(403, 'registration_closed');
  }
}

async function admitPublicRegistration(db, network) {
  const key = createHash('sha256').update(network).digest('hex');
  const limit = db.doc('registrationLimits/' + key);
  await db.runTransaction(async (tx) => {
    await checkRegistrationOpen(tx, db);
    const previous = (await tx.get(limit)).data();
    const now = Date.now();
    const active = previous?.resetAtMs > now;
    const attempts = active ? previous.attempts + 1 : 1;
    if (attempts > 12) throw new RegistrationError(429, 'rate_limited');
    const resetAtMs = active ? previous.resetAtMs : now + 15 * 60 * 1000;
    tx.set(limit, { attempts, resetAtMs });
  });
}

async function verifyAdministrator(auth, header) {
  const token = typeof header === 'string' && /^Bearer ([^\s]{1,8192})$/.exec(header)?.[1];
  if (!token) throw new RegistrationError(403, 'permission_denied');
  try {
    const caller = await auth.verifyIdToken(token, true);
    if (caller.uid === identity.uid && caller.firebase?.sign_in_provider !== 'anonymous') return;
  } catch (error) {
    if (!['auth/argument-error', 'auth/invalid-id-token', 'auth/id-token-expired', 'auth/id-token-revoked',
      'auth/user-disabled', 'auth/user-not-found'].includes(error?.code)) throw error;
  }
  throw new RegistrationError(403, 'permission_denied');
}

async function createAccount(auth, db, input, req) {
  if (!isValidUsername(input?.username) || typeof input.password !== 'string'
    || input.password.length < 6 || input.password.length > 4096
    || (input.displayName !== undefined && typeof input.displayName !== 'string')
    || (input.approved !== undefined && typeof input.approved !== 'boolean')) {
    throw new RegistrationError(400, 'invalid_account');
  }
  const managed = req.headers.authorization !== undefined;
  if (managed) await verifyAdministrator(auth, req.headers.authorization);
  else {
    if (input.approved !== undefined) throw new RegistrationError(403, 'permission_denied');
    await admitPublicRegistration(db, networkFor(req));
  }
  const username = normalizeUsername(input.username);
  const displayName = (input.displayName?.trim() || username).slice(0, 32);
  const user = await auth.createUser({ email: usernameToEmail(username), password: input.password, displayName });
  const now = Date.now();
  const profile = db.doc('users/' + user.uid);
  const approved = managed && input.approved !== false;
  try {
    await db.runTransaction(async (tx) => {
      if (!managed) {
        await checkRegistrationOpen(tx, db);
        // A concurrent sign-in may already have bootstrapped this user's root profile.
        if ((await tx.get(profile)).exists) return;
      }
      tx.set(profile, {
        uid: user.uid, username, displayName, partnerDisplayName: 'שחקן 2', avatar: '💜',
        createdAtMs: now, lastSeenMs: now, updatedAtMs: now, schemaVersion: 1,
        lastRoomId: null, gamesPlayed: 0, approved, banned: false,
      });
    });
  } catch (failure) {
    // A lost acknowledgement can follow a successful write. Inspect it before rolling back.
    const recorded = (await profile.get()).data();
    if (recorded?.uid !== user.uid) {
      await auth.deleteUser(user.uid);
      throw failure;
    }
  }
  return { uid: user.uid, username };
}

export default async function handler(req, res) {
  const methods = ['POST', 'OPTIONS'];
  const origins = gameApiOrigins();
  const headers = cors(req, methods, origins);
  if (!gameApiOriginAllowed(req, origins)) return json(res, 403, { error: 'origin_forbidden' }, headers);
  if (req.method === 'OPTIONS') { res.writeHead(204, headers); return res.end(); }
  if (req.method !== 'POST') return methodNotAllowed(res, methods, headers);
  let body;
  try {
    if (Number(req.headers['content-length']) > MAX_BODY_BYTES) throw new Error();
    body = req.body ?? await readBody(req);
    if (Buffer.byteLength(typeof body === 'string' ? body : JSON.stringify(body)) > MAX_BODY_BYTES) throw new Error();
    if (typeof body === 'string') body = JSON.parse(body);
  } catch { return json(res, 400, { error: 'invalid_account' }, headers); }
  try {
    const app = getServerFirebaseApp();
    const result = await createAccount(getAuth(app), getServerFirestore(app), body, req);
    return json(res, 201, result, headers);
  } catch (error) {
    if (error instanceof RegistrationError) return json(res, error.status, { error: error.message }, headers);
    if (error?.code === 'auth/email-already-exists') return json(res, 409, { error: 'username_taken' }, headers);
    if (error?.code === 'auth/invalid-password') return json(res, 400, { error: 'invalid_account' }, headers);
    return json(res, 503, { error: 'service_unavailable' }, headers);
  }
}
