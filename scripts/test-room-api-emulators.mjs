/** Verify real Firebase ID tokens and room API calls against two loopback emulators. */
import assert from 'node:assert/strict';
import { getAuth } from 'firebase-admin/auth';
import { getServerFirebaseApp, getServerFirestore } from '../api/_lib/firebase-admin.js';
import handler from '../api/rooms.js';

const project = 'demo-double-game';
for (const key of ['FIREBASE_AUTH_EMULATOR_HOST', 'FIRESTORE_EMULATOR_HOST']) {
  if (!/^127\.0\.0\.1:\d+$/.test(process.env[key] ?? '')) throw new Error('Both loopback Firebase emulators are required.');
}
process.env.FIREBASE_PROJECT_ID = project;
process.env.VITE_FIREBASE_PROJECT_ID = project;
delete process.env.FIREBASE_WIF_PROVIDER;
delete process.env.FIREBASE_WIF_SERVICE_ACCOUNT;
delete process.env.VERCEL;
const app = getServerFirebaseApp();
const auth = getAuth(app);
const db = getServerFirestore(app);

async function user(name) {
  const uid = name + '-' + crypto.randomUUID();
  const email = uid + '@example.test';
  const password = 'fixture-for-local-emulator-only';
  await auth.createUser({ uid, email, password });
  await db.collection('users').doc(uid).set({ approved: true, banned: false });
  const tokenResponse = await fetch('http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST +
    '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fixture', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(tokenResponse.ok, true);
  return { uid, token: (await tokenResponse.json()).idToken };
}
async function call(token, body) {
  const req = { method: 'POST', headers: { authorization: 'Bearer ' + token }, socket: { remoteAddress: '127.0.0.1' }, body };
  let output;
  const res = { statusCode: 0, setHeader() {}, end(value) { output = JSON.parse(value); } };
  await handler(req, res);
  return { status: res.statusCode, body: output };
}

const host = await user('host');
const partner = await user('partner');
const created = await call(host.token, { action: 'create', name: 'QA host', eveningTitle: 'QA' });
assert.equal(created.status, 200);
const roomRef = db.collection('rooms').doc(created.body.roomId);
const code = (await roomRef.get()).get('displayCode');
const joined = await call(partner.token, { action: 'join', name: 'QA partner', code });
assert.equal(joined.status, 200);
assert.equal(joined.body.roomId, created.body.roomId);
assert.equal((await roomRef.get()).get('partnerUid'), partner.uid);
await auth.updateUser(partner.uid, { disabled: true });
const stopped = await call(partner.token, { action: 'join', name: 'QA partner', code });
assert.equal(stopped.status, 401);
assert.equal((await call(host.token, { action: 'close', roomId: created.body.roomId })).status, 200);
console.log('PASS room API accepts verified emulator accounts, joins once, rejects disabled sessions and closes the room.');
