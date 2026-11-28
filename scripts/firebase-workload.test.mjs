import { afterEach, expect, it, vi } from 'vitest';
import { deleteApp } from 'firebase-admin/app';
import { ExternalAccountClient } from 'google-auth-library';
import { getVercelOidcToken } from '@vercel/oidc';
import { getServerFirebaseApp, getServerFirestore } from '../api/_lib/firebase-admin.js';

vi.mock('@vercel/oidc', () => ({ getVercelOidcToken: vi.fn() }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('binds Auth and Firestore to the configured project and the same short-lived identity', async () => {
  const project = 'demo-workload';
  const provider = 'projects/12345/locations/global/workloadIdentityPools/test/providers/vercel';
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', project);
  vi.stubEnv('FIREBASE_PROJECT_ID', project);
  vi.stubEnv('FIREBASE_WIF_PROVIDER', provider);
  vi.stubEnv('FIREBASE_WIF_SERVICE_ACCOUNT', 'test@' + project + '.iam.gserviceaccount.com');
  const factory = vi.spyOn(ExternalAccountClient, 'fromJSON');
  const app = getServerFirebaseApp();
  const store = getServerFirestore(app);
  try {
    const client = factory.mock.results[0].value;
    const config = factory.mock.calls[0][0];
    expect(store.projectId).toBe(project);
    expect(getServerFirestore(app)).toBe(store);
    expect(getServerFirebaseApp()).toBe(app);
    getVercelOidcToken.mockResolvedValue('simulated-subject');
    await expect(config.subject_token_supplier.getSubjectToken()).resolves.toBe('simulated-subject');
    expect(config.audience).toBe('//iam.googleapis.com/' + provider);
    expect(getVercelOidcToken).toHaveBeenCalledWith({ audience: 'https://iam.googleapis.com/' + provider });
    vi.spyOn(client, 'getAccessToken').mockResolvedValue({ token: 'simulated-access' });
    client.credentials.expiry_date = Date.now() + 90000;
    const token = await app.options.credential.getAccessToken();
    expect(token.access_token).toBe('simulated-access');
    expect(token.expires_in).toBeGreaterThan(0);
    expect(token.expires_in).toBeLessThanOrEqual(90);
  } finally { await store.terminate(); await deleteApp(app); }
});

it('rejects a partial provider configuration or an identity for a different project', () => {
  vi.stubEnv('FIREBASE_PROJECT_ID', 'demo-wrong');
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'demo-wrong');
  vi.stubEnv('FIREBASE_WIF_PROVIDER', 'projects/12345/locations/global/workloadIdentityPools/test/providers/vercel');
  vi.stubEnv('FIREBASE_WIF_SERVICE_ACCOUNT', '');
  expect(getServerFirebaseApp).toThrow('not_configured');
  vi.stubEnv('FIREBASE_WIF_SERVICE_ACCOUNT', 'test@demo-other.iam.gserviceaccount.com');
  expect(getServerFirebaseApp).toThrow('not_configured');
});
