import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc, getFirestore } from 'firebase/firestore';
import { deleteApp as deleteServerApp } from 'firebase-admin/app';
import { getAuth as getServerAuth } from 'firebase-admin/auth';
import { getFirestore as getServerStore } from 'firebase-admin/firestore';
import handler from '../api/accounts.js';
import { getServerFirebaseApp } from '../api/_lib/firebase-admin.js';
import identity from '../shared/admin-identity.json' with { type: 'json' };
import { usernameToEmail } from '../shared/usernames.mjs';

const projectId = 'demo-double-game';
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const dbHost = process.env.FIRESTORE_EMULATOR_HOST;
if (![authHost, dbHost].every((host) => /^127\.0\.0\.1:\d+$/.test(host ?? ''))) {
  throw new Error('Run using local Auth and Firestore emulators.');
}
process.env.FIREBASE_PROJECT_ID = process.env.VITE_FIREBASE_PROJECT_ID = projectId;
const serverApp = getServerFirebaseApp();
const client = initializeApp({ projectId, apiKey: 'emulator-only' });
const auth = getAuth(client);
connectAuthEmulator(auth, 'http://' + authHost, { disableWarnings: true });
const db = getFirestore(client);
connectFirestoreEmulator(db, '127.0.0.1', Number(dbHost.split(':')[1]));
const server = getServerStore(serverApp);
const serverAuth = getServerAuth(serverApp);
const password = randomUUID();
const suffix = randomUUID().slice(0, 8);
const publicUser = 'public_' + suffix;
const managedUser = 'managed_' + suffix;

async function create(username, token) {
  const req = { method: 'POST', headers: token ? { authorization: 'Bearer ' + token } : {},
    socket: { remoteAddress: '127.0.0.1' }, body: { username, password } };
  const res = { statusCode: 0, setHeader() {}, end(s) { this.body = JSON.parse(s); } };
  await handler(req, res);
  return res;
}

try {
  const config = server.doc('config/app');
  await config.set({ registrationEnabled: true });
  const created = await create(publicUser);
  assert.equal(created.statusCode, 201);
  const publicSignIn = await signInWithEmailAndPassword(auth, usernameToEmail(publicUser), password);
  const uid = publicSignIn.user.uid;
  assert.equal(uid, created.body.uid);
  assert.equal((await getDoc(doc(db, 'users', uid))).get('approved'), false);
  await config.update({ registrationEnabled: false });
  assert.equal((await create(managedUser)).body.error, 'registration_closed');
  await assert.rejects(serverAuth.getUserByEmail(usernameToEmail(managedUser)), { code: 'auth/user-not-found' });
  const existing = await signInWithEmailAndPassword(auth, usernameToEmail(publicUser), password);
  assert.equal(existing.user.uid, uid);
  assert.equal((await create(managedUser, await existing.user.getIdToken())).body.error, 'permission_denied');
  await serverAuth.createUser({ uid: identity.uid, email: 'admin@example.test', password });
  const admin = await signInWithEmailAndPassword(auth, 'admin@example.test', password);
  const managed = await create(managedUser, await admin.user.getIdToken());
  assert.equal(managed.statusCode, 201);
  assert.equal((await server.doc('users/' + managed.body.uid).get()).get('approved'), true);
  assert.equal((await signInWithEmailAndPassword(auth, usernameToEmail(managedUser), password)).user.uid, managed.body.uid);
  console.log('PASS open signup and pending profile, closed signup without an identity, existing login and managed provisioning');
} finally {
  await deleteApp(client);
  await deleteServerApp(serverApp);
}
