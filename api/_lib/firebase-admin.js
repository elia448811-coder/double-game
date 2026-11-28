import { getApps, initializeApp } from 'firebase-admin/app';
import { Firestore, getFirestore } from 'firebase-admin/firestore';
import { ExternalAccountClient, GoogleAuth } from 'google-auth-library';
import { getVercelOidcToken } from '@vercel/oidc';

const federatedStores = new WeakMap();

/** Both values are public resource identifiers, scoped by the Google IAM trust policy. */
function federatedClient(projectId) {
  const provider = process.env.FIREBASE_WIF_PROVIDER;
  const serviceAccount = process.env.FIREBASE_WIF_SERVICE_ACCOUNT;
  if (!provider && !serviceAccount) return null;
  if (!/^projects\/\d+\/locations\/global\/workloadIdentityPools\/[\w-]+\/providers\/[\w-]+$/.test(provider || '') ||
      typeof serviceAccount !== 'string' || !/^[a-z0-9-]+@/.test(serviceAccount) ||
      serviceAccount.split('@').length !== 2 || serviceAccount.split('@')[1] !== projectId + '.iam.gserviceaccount.com') {
    throw new Error('not_configured');
  }
  const audience = '//iam.googleapis.com/' + provider;
  return ExternalAccountClient.fromJSON({
    type: 'external_account', audience,
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    token_url: 'https://sts.googleapis.com/v1/token',
    service_account_impersonation_url: 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' + encodeURIComponent(serviceAccount) + ':generateAccessToken',
    subject_token_supplier: { getSubjectToken: () => getVercelOidcToken({ audience: 'https:' + audience }) },
  });
}

export function getServerFirebaseApp() {
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID;
  if (!projectId || (process.env.VITE_FIREBASE_PROJECT_ID && projectId !== process.env.VITE_FIREBASE_PROJECT_ID)) {
    throw new Error('not_configured');
  }
  const name = 'double-game-api-' + projectId;
  const existing = getApps().find(app => app.name === name);
  if (existing) return existing;
  const client = federatedClient(projectId);
  if (!client) return initializeApp({ projectId }, name);

  const credential = {
    async getAccessToken() {
      const { token } = await client.getAccessToken();
      const expiresIn = Math.floor((client.credentials.expiry_date - Date.now()) / 1000);
      if (!token || !Number.isFinite(expiresIn) || expiresIn <= 0) throw new Error('workload_token_unavailable');
      return { access_token: token, expires_in: expiresIn };
    },
  };
  const app = initializeApp({ projectId, credential }, name);
  // The Admin Firestore factory supports ADC/certificate credentials only.
  federatedStores.set(app, new Firestore({ projectId, auth: new GoogleAuth({ projectId, authClient: client }) }));
  return app;
}

export function getServerFirestore(app) {
  return federatedStores.get(app) ?? getFirestore(app);
}
