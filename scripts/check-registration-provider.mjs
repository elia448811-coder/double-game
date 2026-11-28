import { applicationDefault } from 'firebase-admin/app';

// Read-only rollout check, run with project-scoped Google credentials.
const project = process.env.FIREBASE_PROJECT_ID;
if (!project || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) {
  throw new Error('Set FIREBASE_PROJECT_ID to the intended Firebase project.');
}
const { access_token } = await applicationDefault().getAccessToken();
const response = await fetch('https://identitytoolkit.googleapis.com/admin/v2/projects/' + project + '/config', {
  headers: { Authorization: 'Bearer ' + access_token, 'X-Goog-User-Project': project },
});
if (!response.ok) throw new Error('Unable to read Firebase Auth signup configuration (HTTP ' + response.status + ').');
const config = await response.json();
if (config.client?.permissions?.disabledUserSignup !== true) {
  throw new Error('Direct user signup is enabled on ' + project + '.');
}
console.log('Direct user signup is disabled on ' + project + '.');
