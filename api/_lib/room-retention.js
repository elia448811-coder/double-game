import { FieldPath } from 'firebase-admin/firestore';

// Bounds cover reads as well as deletions. Only projected fields are fetched.
const PAGE_SIZE = 200;
const LANES = [
  ['rooms', 'expiresAtMs', 5],
  ['roomCodes', 'expiresAtMs', 5],
  ['roomAdmissionLimits', 'untilMs', 5],
  ['registrationLimits', 'resetAtMs', 5],
];
const roomChild = (ref, collection) =>
  ref.parent.id === collection && ref.parent.parent?.parent.path === 'rooms';

async function sweepExpired(db, [collection, field, pages], options) {
  const base = db.collection(collection)
    .where(field, '<=', options.now).orderBy(field).limit(options.pageSize).select(field);
  let cursor;
  let eligible = 0;
  for (let page = 0; page < pages && Date.now() < options.deadline; page++) {
    const result = await db.runTransaction(async (tx) => {
      const batch = await tx.get(cursor ? base.startAfter(cursor) : base);
      const targets = batch.docs;
      if (options.apply) for (const doc of targets) tx.delete(doc.ref);
      return { count: targets.length, last: batch.docs.at(-1), full: batch.size === options.pageSize };
    });
    eligible += result.count;
    if (!result.full) return { eligible, more: false };
    cursor = result.last;
  }
  return { eligible, more: true };
}

// Scan the /rooms subtree by document name, independent of user-owned trees
// with similarly named child collections. Checkpoint each page atomically with
// its deletions. On wraparound, later passes revisit rooms that were still live.
async function sweepEvents(db, collection, options) {
  const legacy = collection === 'events';
  const state = db.doc('roomMaintenance/' + collection + 'Sweep');
  const base = db.collectionGroup(collection).orderBy(FieldPath.documentId())
    .endBefore('roomt/0').limit(options.pageSize).select('expiresAtMs');
  let eligible = 0;
  let dryCursor;
  for (let page = 0; page < (legacy ? 10 : 50) && Date.now() < options.deadline; page++) {
    const result = await db.runTransaction(async (tx) => {
      const checkpoint = await tx.get(state);
      const cursor = dryCursor ?? checkpoint.get('after');
      const records = await tx.get(cursor ? base.startAfter(cursor) : base.startAt('roomr/0'));
      const candidates = records.docs.filter(({ ref }) => roomChild(ref, collection));
      let targets;
      if (legacy) {
        const parents = [...new Map(candidates.map(({ ref }) => [ref.parent.parent.path, ref.parent.parent])).values()];
        const parentDocs = parents.length ? await tx.getAll(...parents, { fieldMask: ['expiresAtMs'] }) : [];
        const expired = new Set(parentDocs.filter((doc) =>
          !doc.exists || (Number.isSafeInteger(doc.get('expiresAtMs')) && doc.get('expiresAtMs') <= options.now)
        ).map(({ ref }) => ref.path));
        targets = candidates.filter(({ ref }) => expired.has(ref.parent.parent.path));
      } else {
        targets = candidates.filter((doc) =>
          Number.isSafeInteger(doc.get('expiresAtMs')) && doc.get('expiresAtMs') <= options.now);
      }
      const full = records.size === options.pageSize;
      const after = full ? records.docs.at(-1).ref.path : null;
      if (options.apply) {
        for (const doc of targets) tx.delete(doc.ref);
        if (full || cursor) tx.set(state, { after });
      }
      return { count: targets.length, after, full };
    });
    eligible += result.count;
    if (!result.full) return { eligible, more: false };
    dryCursor = options.apply ? undefined : result.after;
  }
  return { eligible, more: true };
}

export async function sweepRoomRetention(db, { apply = false, now = Date.now(), pageSize = PAGE_SIZE } = {}) {
  const options = { apply, now, deadline: Date.now() + 45_000, pageSize };
  const results = await Promise.all([
    ...LANES.map((lane) => sweepExpired(db, lane, options)),
    sweepEvents(db, 'gameEvents', options),
    sweepEvents(db, 'events', options),
  ]);
  return Object.fromEntries([...LANES.map(([name]) => name), 'gameEvents', 'legacyEvents'].map((name, i) => [name, results[i]]));
}
