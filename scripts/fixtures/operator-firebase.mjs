import { registerHooks } from 'node:module';
import identity from '../../shared/admin-identity.json' with { type: 'json' };

const sdkModules = new Set(['firebase/app', 'firebase/auth', 'firebase/firestore', 'firebase-admin/app', 'firebase-admin/auth']);
registerHooks({
  resolve(specifier, context, next) {
    return sdkModules.has(specifier) ? { url: import.meta.url, shortCircuit: true } : next(specifier, context);
  },
});

const matches = process.env.FIXTURE_ACCOUNT === 'admin';
export const initializeApp = () => ({});
export const getFirestore = () => ({});
export const cert = () => ({});
export const signOut = async () => {};
export function getAuth() {
  return {
    getUser(uid) {
      if (uid !== identity.uid) throw new Error('Unexpected UID lookup');
      return { uid, email: matches ? identity.email : 'different@example.invalid' };
    },
    updateUser(uid, changes) {
      if (uid !== identity.uid || changes.password !== process.env.ADMIN_PASSWORD) throw new Error('Unexpected password update');
      console.log('fixture update keys', Object.keys(changes).sort().join(','));
      return { uid, email: identity.email };
    },
  };
}
export function signInWithEmailAndPassword(_auth, email, password) {
  if (email !== identity.email || password !== process.env.ADMIN_PASSWORD) throw new Error('Unexpected sign-in input');
  return { user: { uid: matches ? identity.uid : 'different-uid' } };
}
export const doc = (_db, ...path) => path.join('/');
export async function runTransaction(_db, work) {
  console.log('fixture transaction');
  await work({
    get: () => ({ exists: () => process.env.FIXTURE_CONFIG === 'exists' }),
    set(path, data) {
      if (path !== 'config/app' || data.updatedBy !== identity.uid) throw new Error('Unexpected config target');
      console.log('fixture config seeded');
    },
  });
}
