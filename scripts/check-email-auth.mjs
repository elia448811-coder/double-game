import { randomBytes } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { connectLocalAuthEmulator } from './test-auth-emulator.mjs';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  deleteUser,
  signOut,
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
if (!connectLocalAuthEmulator(auth)) {
  console.error('Run this account lifecycle check with the local Auth emulator. For existing accounts use ensure:test-users.');
  process.exit(2);
}
const email = `test.${Date.now()}@example.com`;
const password = randomBytes(32).toString('base64url');

console.log('Project:', config.projectId);
console.log('Trying Email/Password with', email);

let probeUser;
try {
  const created = await createUserWithEmailAndPassword(auth, email, password);
  probeUser = created.user;
  console.log('✓ register OK', created.user.uid);
  await signOut(auth);
  const signed = await signInWithEmailAndPassword(auth, email, password);
  probeUser = signed.user;
  console.log('✓ login OK', signed.user.uid);
} catch (error) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : '';
  console.error('✗ Email auth failed:', code || (error instanceof Error ? error.message : error));
  process.exitCode = 1;
} finally {
  if (probeUser) {
    try {
      await deleteUser(probeUser);
      console.log('✓ cleanup user deleted');
    } catch {
      console.error('Could not delete the probe account. Review its UID:', probeUser.uid);
      process.exitCode = 1;
    }
  }
  await deleteApp(app);
}
if (!process.exitCode) console.log(JSON.stringify({ ok: true, emailAuth: true }, null, 2));
