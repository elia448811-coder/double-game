/**
 * Sets password for sole admin via Firebase Admin SDK.
 *
 * Supply ADMIN_PASSWORD from the project secret vault. Point GOOGLE_APPLICATION_CREDENTIALS
 * at the authorized service account file and run npm run set:admin-password.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { adminPassword } from './firebase-script-passwords.mjs';
import { cert, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import identity from '../shared/admin-identity.json' with { type: 'json' };

const password = adminPassword();

const saPath = resolve(
  process.cwd(),
  process.env.GOOGLE_APPLICATION_CREDENTIALS || 'service-account.local.json',
);

if (!existsSync(saPath)) {
  console.error('Missing service account file:', saPath);
  console.error('Point GOOGLE_APPLICATION_CREDENTIALS at the authorized service account file.');
  process.exit(2);
}

const sa = JSON.parse(readFileSync(saPath, 'utf8'));
const auth = getAuth(initializeApp({ credential: cert(sa) }));
const account = await auth.getUser(identity.uid);
if (account.email?.toLowerCase() !== identity.email) {
  throw new Error('The administrator UID has a different login address. Check the Firebase project and account.');
}
const user = await auth.updateUser(identity.uid, { password });

console.log(
  JSON.stringify(
    {
      ok: true,
      uid: user.uid,
      email: user.email,
      message: 'Password updated. Login on the site with this email + new password.',
    },
    null,
    2,
  ),
);
process.exit(0);
