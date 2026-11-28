/**
 * Verify the pre-provisioned admin account and seed missing site settings.
 * Supply ADMIN_PASSWORD through the project secret vault.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { adminPassword } from './firebase-script-passwords.mjs';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { doc, getFirestore, runTransaction } from 'firebase/firestore';
import identity from '../shared/admin-identity.json' with { type: 'json' };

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

const ADMIN_EMAIL = identity.email;
const password = adminPassword();

const config = {
  apiKey: process.env.VITE_FIREBASE_API_KEY?.trim(),
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN?.trim(),
  projectId: process.env.VITE_FIREBASE_PROJECT_ID?.trim(),
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET?.trim(),
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim(),
  appId: process.env.VITE_FIREBASE_APP_ID?.trim(),
};

const app = initializeApp(config);
const auth = getAuth(app);
const db = getFirestore(app);

const signed = await signInWithEmailAndPassword(auth, ADMIN_EMAIL, password);
try {
  if (signed.user.uid !== identity.uid) throw new Error('The signed-in account is not the configured administrator.');
  const ref = doc(db, 'config', 'app');
  await runTransaction(db, async (transaction) => {
    if ((await transaction.get(ref)).exists()) return;
    transaction.set(ref, {
      registrationEnabled: true,
      welcomeTitle: 'ספין זוגי',
      welcomeSubtitle: 'התחברו עם שם משתמש וסיסמה כדי להתחיל',
      updatedAtMs: Date.now(),
      updatedBy: signed.user.uid,
    });
  });
  console.log(JSON.stringify({ ok: true, uid: signed.user.uid }));
} finally {
  await signOut(auth);
}
process.exit(0);
