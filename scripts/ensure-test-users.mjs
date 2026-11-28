/**
 * Validates two pre-provisioned accounts and saves metadata to test-users.local.json.
 * The local Authentication emulator also supports creating missing fixture accounts.
 */
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { requiredPassword } from './firebase-script-passwords.mjs';
import { connectLocalAuthEmulator } from './test-auth-emulator.mjs';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';

function loadEnvFile(name) {
  const path = resolve(process.cwd(), name);
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env) || process.env[key] === '') process.env[key] = value;
  }
}

loadEnvFile('.env');
loadEnvFile('.env.local');

const DOMAIN = 'users.couplespin.app';

function toHex(value) {
  return Buffer.from(value, 'utf8').toString('hex');
}

function usernameToEmail(username) {
  return `${toHex(username.trim().toLowerCase())}@${DOMAIN}`;
}

const USERS = [
  {
    username: 'test_host',
    password: requiredPassword('TEST_HOST_PASSWORD'),
    displayName: 'מארח בדיקה',
    role: 'host',
  },
  {
    username: 'test_partner',
    password: requiredPassword('TEST_PARTNER_PASSWORD'),
    displayName: 'שותף בדיקה',
    role: 'partner',
  },
];

const config = {
  apiKey: process.env.VITE_FIREBASE_API_KEY?.trim(),
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN?.trim(),
  projectId: process.env.VITE_FIREBASE_PROJECT_ID?.trim(),
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET?.trim(),
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim(),
  appId: process.env.VITE_FIREBASE_APP_ID?.trim(),
};

if (!config.apiKey || !config.projectId) {
  console.error('Missing Firebase config');
  process.exit(2);
}

const app = initializeApp(config);
const auth = getAuth(app);
const localEmulator = connectLocalAuthEmulator(auth);
const outPath = resolve(process.cwd(), 'test-users.local.json');
const results = [];

for (const { username, password, displayName, role } of USERS) {
  const email = usernameToEmail(username);
  await signOut(auth).catch(() => {});
  if (localEmulator) {
    try {
      const created = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(created.user, { displayName });
      console.log('✓ created', username, created.user.uid);
      results.push({ username, displayName, role, uid: created.user.uid, status: 'created' });
      continue;
    } catch (error) {
      if (error?.code !== 'auth/email-already-in-use') throw error;
    }
  }
  const signed = await signInWithEmailAndPassword(auth, email, password);
  console.log('✓ exists (login ok)', username, signed.user.uid);
  results.push({ username, displayName, role, uid: signed.user.uid, status: 'existing' });
}

await signOut(auth).catch(() => {});

const payload = {
  projectId: config.projectId,
  updatedAt: new Date().toISOString(),
  users: results,
};

writeFileSync(outPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
console.log('✓ saved', outPath);
await deleteApp(app);
