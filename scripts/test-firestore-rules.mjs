/** Run against the local Firestore emulator; never connects to production. */
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import adminIdentity from '../shared/admin-identity.json' with { type: 'json' };
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initializeApp as initializeAdminApp, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import { getFirestore as getServerStore } from 'firebase-admin/firestore';
import { sweepRoomRetention } from '../api/_lib/room-retention.js';
import { appendEvent, consumeAdmission, createRoom, joinRoom, closeRoom, validRoomRequest } from '../api/_lib/rooms.js';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, limit, limitToLast, orderBy, query, where, setDoc, updateDoc, writeBatch, deleteDoc, serverTimestamp } from 'firebase/firestore';

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Start the Firestore emulator before running this test.');
const environment = await initializeTestEnvironment({
  projectId: 'demo-double-game',
  firestore: { rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8') },
});
const adminApp = initializeAdminApp({ projectId: 'demo-double-game' });
const server = getServerStore(adminApp);
const results = [];
async function check(name, action) { await action(); results.push(name); console.log('PASS', name); }
const auth = (uid) => environment.authenticatedContext(uid, {
  email: `${uid}@example.test`, firebase: { sign_in_provider: 'password' },
}).firestore();
const host = auth('host'); const partner = auth('partner'); const other = auth('other');
const now = Date.now();
const room = {
  roomId: 'qa-room', displayCode: '12345678', code: '12345678', hostUid: 'host', partnerUid: null,
  hostName: 'QA host', partnerName: null, status: 'waiting', createdAtMs: now, updatedAtMs: now,
  expiresAtMs: now + 60 * 60 * 1000, version: 0, eveningTitle: 'QA', lastEventId: null,
  updatedBy: 'host', hostReady: false, partnerReady: false, hostLastSeenMs: now, partnerLastSeenMs: 0,
};
try {
  await environment.clearFirestore();
  await environment.withSecurityRulesDisabled(async (context) => {
    for (const uid of ['host', 'partner', 'other', 'pending', 'banned']) {
      await setDoc(doc(context.firestore(), 'users', uid), {
        uid, approved: uid !== 'pending', banned: uid === 'banned', adminNote: '',
        displayName: 'QA', partnerDisplayName: 'Partner', createdAtMs: now,
        lastSeenMs: now, updatedAtMs: now, schemaVersion: 1,
      });
    }
    await setDoc(doc(context.firestore(), 'users', 'legacy'), { uid: 'legacy', banned: false });
    await setDoc(doc(context.firestore(), 'contentItems', 'qa'), { title: 'QA question' });
    await setDoc(doc(context.firestore(), 'roomCodes', '87654321'), { expiresAtMs: now - 1000, hostUid: 'host', roomId: 'expired' });
  });
  await check('admission does not expose unreserved code lookups', async () => {
    await assertFails(getDoc(doc(host, 'roomCodes', '12345678')));
  });
  for (const uid of ['pending', 'banned', 'missing', 'legacy']) {
    await check(`${uid} account cannot look up codes or read content`, async () => {
      await assertFails(getDoc(doc(auth(uid), 'roomCodes', '12345678')));
      await assertFails(getDoc(doc(auth(uid), 'contentItems', 'qa')));
    });
  }
  await check('registration records explicit pending approval', async () => {
    const uid = 'new-account';
    const profile = { uid, displayName: 'QA', partnerDisplayName: 'Partner',
      createdAtMs: now, lastSeenMs: now, updatedAtMs: now, schemaVersion: 1 };
    const ref = doc(auth(uid), 'users', uid);
    await assertFails(setDoc(ref, profile));
    await assertFails(setDoc(ref, { ...profile, approved: false, cloudData: {} }));
    await assertFails(setDoc(ref, { ...profile, approved: false, avatar: { cargo: true } }));
    await assertSucceeds(setDoc(ref, { ...profile, approved: false }));
  });
  await check('the public registration switch controls new profiles while existing and managed accounts retain access', async () => {
    const admin = auth(adminIdentity.uid);
    const settings = doc(admin, 'config', 'app');
    const profile = { uid: 'managed', displayName: 'Managed', partnerDisplayName: 'Partner',
      createdAtMs: now, lastSeenMs: now, updatedAtMs: now, schemaVersion: 1, approved: false };
    await assertSucceeds(setDoc(settings, { registrationEnabled: false, updatedBy: adminIdentity.uid }));
    await assertFails(setDoc(doc(auth(profile.uid), 'users', profile.uid), profile));
    await assertSucceeds(setDoc(doc(admin, 'users', profile.uid), { ...profile, approved: true }));
    await assertSucceeds(getDoc(doc(auth(profile.uid), 'users', profile.uid)));
    await assertSucceeds(updateDoc(doc(host, 'users', 'host'), { displayName: 'Existing' }));
    await assertSucceeds(updateDoc(settings, { registrationEnabled: true }));
    await assertSucceeds(setDoc(doc(auth('open'), 'users', 'open'), { ...profile, uid: 'open' }));
  });
  await check('admin authority requires the pinned UID even for a verified matching email', async () => {
    for (const verified of [false, true]) {
      const db = environment.authenticatedContext('different-uid', {
        email: adminIdentity.email, email_verified: verified, firebase: { sign_in_provider: 'password' },
      }).firestore();
      await assertFails(updateDoc(doc(db, 'users', 'pending'), { approved: true }));
      await assertFails(setDoc(doc(db, 'config', 'app'), { registrationEnabled: true, updatedBy: 'different-uid' }));
    }
  });
  await check('only the administrator can read or store private account notes', async () => {
    const admin = auth(adminIdentity.uid);
    const privateNote = doc(admin, 'adminUserNotes', 'host');
    await assertSucceeds(setDoc(privateNote, { note: 'review' }));
    await assertSucceeds(getDoc(privateNote));
    await assertFails(getDoc(doc(host, 'adminUserNotes', 'host')));
    await assertFails(setDoc(doc(host, 'adminUserNotes', 'host'), { note: 'edit' }));
    await assertFails(updateDoc(doc(admin, 'users', 'host'), { adminNote: 'review' }));
    await environment.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), 'users', 'legacy-note'), { uid: 'legacy-note', adminNote: 'review' });
    });
    await assertFails(getDoc(doc(auth('legacy-note'), 'users', 'legacy-note')));
    await assertSucceeds(getDoc(doc(admin, 'users', 'legacy-note')));
  });
  await check('isolated couple-spin backups validate owner, name, size and timestamp', async () => {
    const path = ['users', 'host', 'coupleSpinBackup', 'bundle'];
    const value = { payload: '{}', updatedAtMs: now, updatedAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(host, ...path), value));
    await assertSucceeds(getDoc(doc(host, ...path)));
    await assertFails(getDoc(doc(partner, ...path)));
    await assertFails(setDoc(doc(host, ...path), { ...value, payload: 'א'.repeat(350001) }));
    await assertFails(setDoc(doc(host, ...path), { ...value, extra: true }));
    await assertFails(setDoc(doc(host, 'users/host/coupleSpinBackup/other'), value));
    await assertFails(setDoc(doc(auth('pending'), 'users/pending/coupleSpinBackup/bundle'), value));
    await assertSucceeds(deleteDoc(doc(host, ...path)));
  });
  for (const uid of ['pending', 'banned', 'legacy', 'missing']) {
    await check(uid + ' can check its root status but cannot update the root or access private cloud documents', async () => {
      const db = auth(uid);
      await assertSucceeds(getDoc(doc(db, 'users', uid)));
      await assertFails(updateDoc(doc(db, 'users', uid), { lastSeenMs: now + 1 }));
      for (const [group, name] of [['data', 'bundle'], ['data', 'activeGame'], ['meta', 'health'], ['meta', 'profile']]) {
        const ref = doc(db, 'users', uid, group, name);
        await assertFails(getDoc(ref));
        await assertFails(setDoc(ref, { schemaVersion: 1 }));
      }
    });
  }
  await check('a ban revokes access to saved cloud state, and approval restores it', async () => {
    const owner = auth('managed');
    const saved = doc(owner, 'users', 'managed', 'data', 'bundle');
    const adminRecord = doc(auth(adminIdentity.uid), 'users', 'managed');
    await assertSucceeds(setDoc(saved, { schemaVersion: 2 }));
    await assertSucceeds(updateDoc(adminRecord, { banned: true }));
    await assertFails(getDoc(saved));
    await assertFails(deleteDoc(saved));
    await assertSucceeds(updateDoc(adminRecord, { banned: false, approved: true }));
    await assertSucceeds(getDoc(saved));
    await assertFails(setDoc(doc(owner, 'users', 'managed', 'meta', 'unrecognized'), {}));
    await assertFails(setDoc(doc(owner, 'users', 'managed', 'data', 'bundle', 'extra', 'entry'), {}));
  });
  await check('anonymous account cannot look up room codes', async () => {
    const anonymous = environment.authenticatedContext('anonymous', { firebase: { sign_in_provider: 'anonymous' } }).firestore();
    await assertFails(getDoc(doc(anonymous, 'roomCodes', '12345678')));
    for (const db of [anonymous, environment.unauthenticatedContext().firestore()]) {
      await assertFails(getDoc(doc(db, 'users', 'anonymous', 'data', 'bundle')));
      await assertFails(setDoc(doc(db, 'users', 'anonymous', 'meta', 'profile'), { schemaVersion: 1 }));
    }
  });
  await check('code enumeration and expired code lookup are denied', async () => {
    await assertFails(getDocs(collection(host, 'roomCodes')));
    await assertFails(getDoc(doc(host, 'roomCodes', '87654321')));
  });
  const owner = { uid: 'host' }, guest = { uid: 'partner' };
  const open = { action: 'create', name: 'Host', eveningTitle: 'QA' };
  let id, code, eventId;
  await check('server reserves an invite and creates a private waiting room', async () => {
    const batch = writeBatch(host);
    batch.set(doc(host, 'rooms', 'qa-room'), room);
    batch.set(doc(host, 'roomCodes', '12345678'), { roomId: 'qa-room', hostUid: 'host' });
    await assertFails(batch.commit());
    await assert.rejects(createRoom(server, { uid: 'pending' }, open), /permission_denied/);
    id = await createRoom(server, owner, open);
    code = (await assertSucceeds(getDoc(doc(host, 'rooms', id)))).get('displayCode');
    assert.match(code, /^\d{8}$/);
    await assertFails(getDoc(doc(partner, 'roomCodes', code)));
    await assertFails(getDoc(doc(partner, 'rooms', id)));
    await assertFails(getDocs(query(collection(partner, 'rooms'), where('status', '==', 'waiting'), limit(1))));
    await assertFails(updateDoc(doc(partner, 'rooms', id), { partnerUid: 'partner', status: 'lobby' }));
  });
  const join = () => ({ action: 'join', code, name: 'Guest' });
  await check('trusted admission supports host and partner rejoin and gives outsiders one generic failure', async () => {
    await consumeAdmission(server, guest, 'qa-network-a');
    assert.equal(await joinRoom(server, owner, join()), id);
    assert.equal(await joinRoom(server, guest, join()), id);
    assert.equal(await joinRoom(server, guest, join()), id);
    await assertSucceeds(getDoc(doc(partner, 'rooms', id)));
    await assert.rejects(joinRoom(server, { uid: 'other' }, join()), /room_not_found/);
    await assert.rejects(joinRoom(server, { uid: 'other' }, { ...join(), code: '00000000' }), /room_not_found/);
  });
  await check('concurrent admissions cannot claim the same open seat', async () => {
    const fresh = await createRoom(server, owner, open);
    const freshCode = (await server.collection('rooms').doc(fresh).get()).get('displayCode');
    const outcomes = await Promise.allSettled([guest, { uid: 'other' }].map((identity) =>
      joinRoom(server, identity, { ...join(), code: freshCode })));
    assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(outcomes.find((result) => result.status === 'rejected').reason.message, 'room_not_found');
  });
  await check('account and network admission counters persist across independent calls', async () => {
    const a = { uid: 'other' };
    for (let n = 0; n < 10; n++) await consumeAdmission(server, a, 'qa-network-' + n);
    await assert.rejects(consumeAdmission(server, a, 'another-network'), /join_rate_limited/);
    for (let n = 0; n < 31; n++) {
      const candidate = { uid: 'network-qa-' + n };
      await server.collection('users').doc(candidate.uid).set({ approved: true });
      if (n < 30) await consumeAdmission(server, candidate, 'qa-shared-network');
      else await assert.rejects(consumeAdmission(server, candidate, 'qa-shared-network'), /join_rate_limited/);
    }
  });
  await check('server commits only authorized events with the next version and retains a retry once', async () => {
    const event = { action: 'event', roomId: id, eventId: randomUUID(), type: 'GAME_STARTED', payload: {} };
    assert.equal(validRoomRequest(event), true);
    assert.equal(validRoomRequest({ ...event, version: 10 }), false);
    assert.equal(validRoomRequest({ ...event, payload: { gameState: {} } }), false);
    await assert.rejects(appendEvent(server, guest, event), /permission_denied/);
    await assert.rejects(appendEvent(server, owner, event), /not_ready/);
    await assertSucceeds(updateDoc(doc(host, 'rooms', id), { hostReady: true }));
    await assertSucceeds(updateDoc(doc(partner, 'rooms', id), { partnerReady: true }));
    const ready = { ...event, type: 'PLAYER_READY', eventId: randomUUID(), payload: { ready: true } };
    const writes = await Promise.all([appendEvent(server, owner, ready), appendEvent(server, guest, { ...ready, eventId: randomUUID() })]);
    assert.deepEqual(writes.sort(), [1, 2]);
    assert.equal(await appendEvent(server, owner, event), 3);
    assert.equal(await appendEvent(server, owner, event), 3);
    eventId = event.eventId;
    const stored = (await server.collection('rooms').doc(id).collection('gameEvents').doc(eventId).get()).data();
    assert.equal(stored.version, 3);
    assert.equal(stored.expiresAtMs, (await server.collection('rooms').doc(id).get()).get('expiresAtMs'));
    await assertFails(updateDoc(doc(host, 'rooms', id), { version: 4, lastEventId: 'qa' }));
    await assertFails(setDoc(doc(host, 'rooms', id, 'gameEvents', 'test-event'), { createdBy: 'host' }));
    await assertFails(getDoc(doc(host, 'rooms', id, 'events', 'legacy-event')));
  });
  await check('only current members can query bounded event windows during the room lifetime', async () => {
    const events = collection(partner, 'rooms', id, 'gameEvents');
    await assertSucceeds(getDoc(doc(partner, 'rooms', id, 'gameEvents', eventId)));
    const result = await assertSucceeds(getDocs(query(events, where('version', '>', 1), orderBy('version'), limitToLast(32))));
    assert.deepEqual(result.docs.map((entry) => entry.get('version')), [2, 3]);
    await assertFails(getDocs(events));
    await assertFails(getDocs(query(events, limit(33))));
    await assertFails(getDoc(doc(other, 'rooms', id, 'gameEvents', eventId)));
    const expired = await createRoom(server, owner, open);
    await server.collection('rooms').doc(expired).update({ expiresAtMs: now - 1000 });
    await assertFails(getDocs(query(collection(host, 'rooms', expired, 'gameEvents'), limit(1))));
    await assert.rejects(appendEvent(server, owner, { roomId: expired, eventId: randomUUID(), type: 'PLAYER_READY', payload: {} }), /room_not_found/);
  });
  await check('an exhausted event budget cannot advance the room version', async () => {
    const ref = server.collection('rooms').doc(id);
    await ref.update({ hostEventBudget: { count: 150, untilMs: Date.now() + 60_000 } });
    await assert.rejects(appendEvent(server, owner, { type: 'TURN_CHANGED', payload: { currentPlayerIndex: 1 },
      roomId: id, eventId: randomUUID() }), /sync_failed/);
    assert.equal((await ref.get()).get('version'), 3);
  });
  await check('scheduled retention preserves live rooms and removes expired events and legacy orphans', async () => {
    const parent = server.collection('rooms').doc('legacy-retention');
    const active = parent.collection('events').doc('retention-qa');
    const orphan = server.collection('rooms').doc('gone-retention').collection('events').doc('retention-qa');
    const expired = server.collection('rooms').doc('old-retention');
    const oldEvent = expired.collection('gameEvents').doc('qa-old');
    const unrelated = server.doc('other/parent/events/retention-qa');
    await parent.set({ expiresAtMs: now + 60_000 }); await expired.set({ expiresAtMs: now - 1 });
    await active.set({ type: 'PLAYER_READY' }); await orphan.set({ type: 'PLAYER_READY' });
    await oldEvent.set({ expiresAtMs: now - 1 }); await unrelated.set({ type: 'other' });
    const script = fileURLToPath(new URL('./sweep-room-retention.mjs', import.meta.url));
    const args = [script, '--project=demo-double-game'];
    const dry = JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8' }));
    assert.ok(dry.results.legacyEvents.eligible >= 1);
    assert.equal((await orphan.get()).exists, true);
    execFileSync(process.execPath, [...args, '--apply']);
    assert.equal((await active.get()).exists, true); assert.equal((await unrelated.get()).exists, true);
    assert.equal((await orphan.get()).exists, false); assert.equal((await expired.get()).exists, false);
    assert.equal((await oldEvent.get()).exists, false);
    const expiredCounter = server.collection('registrationLimits').doc('old-counter');
    await expiredCounter.set({ resetAtMs: now - 1 });
    await sweepRoomRetention(server, { apply: true, pageSize: 1 });
    assert.equal((await expiredCounter.get()).exists, false);
  });
  await check('regular account cannot approve itself or modify public configuration', async () => {
    await assertFails(updateDoc(doc(auth('pending'), 'users', 'pending'), { approved: true }));
    await assertFails(setDoc(doc(host, 'config', 'qa-probe'), { updatedBy: 'host' }));
  });
  await check('blocked account cannot unban itself', async () => {
    await assertFails(updateDoc(doc(auth('banned'), 'users', 'banned'), { banned: false }));
  });
  await check('own profile and cloud bundle writes remain available', async () => {
    await assertSucceeds(updateDoc(doc(host, 'users', 'host'), { displayName: 'Updated QA name', updatedAtMs: now + 1 }));
    await assertSucceeds(setDoc(doc(host, 'users', 'host', 'data', 'bundle'), { schemaVersion: 2 }));
    await assertFails(setDoc(doc(other, 'users', 'host', 'data', 'bundle'), { schemaVersion: 2 }));
  });
  await check('partner can leave and only the host can close the room and its invite atomically', async () => {
    await assertSucceeds(updateDoc(doc(partner, 'rooms', id), {
      partnerUid: null, partnerName: null, partnerReady: false, partnerLastSeenMs: 0,
      status: 'waiting', updatedBy: 'partner', updatedAtMs: now,
    }));
    await assertFails(getDoc(doc(partner, 'rooms', id, 'gameEvents', eventId)));
    await assert.rejects(closeRoom(server, guest, id), /room_not_found/);
    await assertFails(deleteDoc(doc(host, 'rooms', id)));
    await closeRoom(server, owner, id);
    assert.equal((await server.collection('rooms').doc(id).get()).exists, false);
    assert.equal((await server.collection('roomCodes').doc(code).get()).exists, false);
    await assertFails(getDoc(doc(host, 'rooms', id, 'gameEvents', eventId)));
  });
  console.log(`${results.length} Firestore rule checks passed`);
} finally { await environment.cleanup(); await deleteAdminApp(adminApp); }
