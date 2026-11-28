/** Report a bounded sweep; pass --apply only to carry out deletions. */
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { sweepRoomRetention } from '../api/_lib/room-retention.js';

const projectId = process.argv.find((arg) => arg.startsWith('--project='))?.slice(10);
if (!projectId) throw new Error('Pass --project=<Firebase project ID>. Add --apply to delete expired data.');
const apply = process.argv.includes('--apply');
const app = initializeApp({ projectId });
try {
  const results = await sweepRoomRetention(getFirestore(app), { apply });
  console.log(JSON.stringify({ projectId, mode: apply ? 'applied' : 'dry-run', results }));
} finally { await deleteApp(app); }
