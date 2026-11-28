import { connectAuthEmulator } from 'firebase/auth';

export function connectLocalAuthEmulator(auth) {
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (!host) return false;
  const match = /^(?:127\.0\.0\.1|localhost|\[::1\]):([0-9]{1,5})$/.exec(host);
  if (!match || Number(match[1]) < 1 || Number(match[1]) > 65535) {
    throw new Error('FIREBASE_AUTH_EMULATOR_HOST must point to a loopback host and port.');
  }
  connectAuthEmulator(auth, `http://${host}`, { disableWarnings: true });
  return true;
}
