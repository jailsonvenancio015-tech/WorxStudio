import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SAVED_ACCOUNTS,
  normalizeHandle,
  validatePassword,
  generateUniqueUserId,
  clampImageAdjust,
  upsertAccountSlot,
  removeAccountSlot,
  canEditDocument,
  canManagePermissions,
  canViewDocument,
  canSendChat,
  voteOnPoll,
  computePollStats,
  appendEditHistory,
  sanitizeMediaUrl,
  normalizeAvatarShape,
  isSafeGradientCss,
  sanitizeProfileVisual,
  generateRandomGradient,
  shouldAcceptRoomRevision,
  mergeOfflineWorkspaceSync,
} from './domain.ts';

test('normalizeHandle normalizes @handles and rejects invalid formats', () => {
  assert.deepEqual(normalizeHandle('Ana.Dev_01'), { ok: true, handle: '@ana.dev_01' });
  assert.deepEqual(normalizeHandle('  @Carlos99  '), { ok: true, handle: '@carlos99' });
  assert.equal(normalizeHandle('ab').ok, false);
  assert.equal(normalizeHandle('_invalid').ok, false);
  assert.equal(normalizeHandle('bad handle!').ok, false);
});

test('validatePassword enforces minimum security bounds', () => {
  assert.equal(validatePassword('12345').ok, false);
  assert.equal(validatePassword('SenhaForte1').ok, true);
});

test('generateUniqueUserId avoids collisions and formats WX-XXXXXX', () => {
  const existing = new Set(['WX-ABCDEF']);
  const id = generateUniqueUserId(existing);
  assert.match(id, /^WX-[A-Z0-9]{6}$/);
  assert.notEqual(id, 'WX-ABCDEF');
});

test('account slots allow up to 5 accounts, move active to front, and remove cleanly', () => {
  let slots: string[] = [];
  for (let i = 1; i <= MAX_SAVED_ACCOUNTS; i++) {
    const res = upsertAccountSlot(slots, `u${i}`);
    assert.equal(res.ok, true);
    if (res.ok) slots = res.slots;
  }
  assert.equal(slots.length, 5);
  assert.equal(slots[0], 'u5');

  // Re-adding an existing account moves it to front without error
  const switchRes = upsertAccountSlot(slots, 'u2');
  assert.equal(switchRes.ok, true);
  if (switchRes.ok) {
    assert.equal(switchRes.slots[0], 'u2');
    assert.equal(switchRes.slots.length, 5);
    slots = switchRes.slots;
  }

  // Adding a 6th distinct account fails
  const sixth = upsertAccountSlot(slots, 'u6');
  assert.equal(sixth.ok, false);

  // Removing opens a slot
  const afterRemove = removeAccountSlot(slots, 'u3');
  assert.equal(afterRemove.length, 4);
  const retry = upsertAccountSlot(afterRemove, 'u6');
  assert.equal(retry.ok, true);
});

test('permission matrix enforces host, editor, and viewer boundaries', () => {
  assert.equal(canEditDocument('host'), true);
  assert.equal(canEditDocument('editor'), true);
  assert.equal(canEditDocument('viewer'), false);
  assert.equal(canEditDocument(null), false);

  assert.equal(canManagePermissions('host'), true);
  assert.equal(canManagePermissions('editor'), false);
  assert.equal(canManagePermissions('viewer'), false);

  assert.equal(canViewDocument('viewer'), true);
  assert.equal(
    canSendChat('viewer', { canChat: false }),
    false
  );
  assert.equal(
    canSendChat('viewer', { canChat: true }),
    true
  );
});

test('voteOnPoll guarantees one vote per user and computes percentages', () => {
  let options = [
    { id: 'a', label: 'Modo Escuro', votes: [] as string[] },
    { id: 'b', label: 'Modo Sépia', votes: [] as string[] },
  ];
  options = voteOnPoll(options, 'a', 'u1');
  options = voteOnPoll(options, 'a', 'u2');
  // u1 changes vote from a to b
  options = voteOnPoll(options, 'b', 'u1');

  const stats = computePollStats(options, 'u1');
  assert.equal(stats.totalVotes, 2);
  assert.equal(stats.items[0].count, 1);
  assert.equal(stats.items[0].percent, 50);
  assert.equal(stats.items[0].votedByViewer, false);
  assert.equal(stats.items[1].count, 1);
  assert.equal(stats.items[1].percent, 50);
  assert.equal(stats.items[1].votedByViewer, true);
});

test('appendEditHistory coalesces rapid same-block edits and tracks distinct edits', () => {
  const baseEntry = {
    id: 'e1',
    pageId: 'p1',
    pageTitle: 'Roadmap',
    blockId: 'b1',
    action: 'edit_block' as const,
    summary: 'Editou bloco',
    userId: 'u1',
    handle: '@ana',
    displayName: 'Ana',
    color: '#60A5FA',
    timestamp: 10000,
  };
  let history = appendEditHistory([], baseEntry);
  history = appendEditHistory(history, { ...baseEntry, id: 'e2', timestamp: 13000, summary: 'Editou bloco novamente' });
  assert.equal(history.length, 1);
  assert.equal(history[0].id, 'e2');

  history = appendEditHistory(history, { ...baseEntry, id: 'e3', blockId: 'b2', timestamp: 14000 });
  assert.equal(history.length, 2);
});

test('clampImageAdjust & sanitizeMediaUrl enforce safe bounds', () => {
  assert.deepEqual(clampImageAdjust({ zoom: 9, x: -20, y: 140 }), { zoom: 3, x: 0, y: 100 });
  assert.equal(sanitizeMediaUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeMediaUrl('data:text/html;base64,PHNjcmlwdD4='), '');
  assert.equal(sanitizeMediaUrl('https://example.com/a.png'), 'https://example.com/a.png');
});

test('avatar shape, gradient CSS validation, and random multi-style gradient generator', () => {
  assert.equal(normalizeAvatarShape('squircle'), 'squircle');
  assert.equal(normalizeAvatarShape('hex'), 'hex');
  assert.equal(normalizeAvatarShape('unknown-shape'), 'circle');

  for (const style of ['linear', 'radial', 'conic', 'mesh', 'aurora'] as const) {
    const gen = generateRandomGradient(style);
    assert.equal(gen.style, style);
    assert.equal(isSafeGradientCss(gen.css), true);
    assert.equal(sanitizeProfileVisual(gen.css), gen.css);
  }

  assert.equal(isSafeGradientCss('linear-gradient(135deg, #111 0%, #222 100%); alert(1)'), false);
  assert.equal(isSafeGradientCss('linear-gradient(90deg, red, url(javascript:alert(1)))'), false);
  assert.equal(sanitizeProfileVisual('data:image/png;base64,AAAA').startsWith('data:image/png'), true);
});

test('shouldAcceptRoomRevision keeps monotonic live edits in order', () => {
  assert.equal(shouldAcceptRoomRevision(5, 6), true);
  assert.equal(shouldAcceptRoomRevision(5, 5), true);
  assert.equal(shouldAcceptRoomRevision(6, 4), false);
});

test('mergeOfflineWorkspaceSync preserves newer offline and non-conflicting server pages', () => {
  const serverWs = {
    pages: {
      p1: { id: 'p1', title: 'Old Server', updatedAt: 100 },
      p2: { id: 'p2', title: 'Server Only', updatedAt: 200 },
    },
    folders: [{ id: 'f1', name: 'Server Folder' }],
  };
  const offlineWs = {
    pages: {
      p1: { id: 'p1', title: 'New Offline', updatedAt: 300 },
      p3: { id: 'p3', title: 'Created Offline', updatedAt: 350 },
    },
    folders: [{ id: 'f2', name: 'Offline Folder' }],
  };

  const merged = mergeOfflineWorkspaceSync(serverWs, offlineWs, 350, 200);
  assert.equal(merged.pages?.p1.title, 'New Offline');
  assert.equal(merged.pages?.p2.title, 'Server Only');
  assert.equal(merged.pages?.p3.title, 'Created Offline');
  assert.equal(merged.folders?.length, 2);
});
