/** Admission is performed atomically by the authenticated rooms endpoint. */
import { json } from './_lib/auth.js';
export default function handler(_req, res) {
  json(res, 410, { ok: false, error: 'client_update_required' }, { 'Cache-Control': 'no-store' });
}
