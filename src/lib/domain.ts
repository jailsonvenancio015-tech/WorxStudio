export const MAX_SAVED_ACCOUNTS = 5;

export const USER_CURSOR_PALETTE = [
  '#60A5FA', // Sky Blue
  '#34D399', // Emerald
  '#F472B6', // Pink
  '#FBBF24', // Amber
  '#A78BFA', // Violet
  '#FB7185', // Rose
  '#22D3EE', // Cyan
  '#FB923C', // Orange
  '#4ADE80', // Green
  '#818CF8', // Indigo
] as const;

export type CollabRole = 'host' | 'editor' | 'viewer';

export type AvatarShape = 'circle' | 'squircle' | 'rounded' | 'hex';

export type GradientStyleType = 'linear' | 'radial' | 'conic' | 'mesh' | 'aurora';

export interface ImageAdjust {
  zoom: number;
  x: number; // 0..100 percentage focal point
  y: number; // 0..100 percentage focal point
}

export interface GuestPermission {
  userId: string;
  handle: string;
  displayName: string;
  color: string;
  avatar?: string;
  avatarShape?: AvatarShape;
  role: 'editor' | 'viewer';
  canChat: boolean;
  canComment: boolean;
  joinedAt: number;
  online?: boolean;
}

export interface EditHistoryEntry {
  id: string;
  pageId: string;
  pageTitle: string;
  blockId?: string;
  action: 'edit_block' | 'add_block' | 'delete_block' | 'rename_page' | 'restore_snapshot' | 'permission_change' | 'sync_offline';
  summary: string;
  userId: string;
  handle: string;
  displayName: string;
  color: string;
  timestamp: number;
}

export interface PollOption {
  id: string;
  label: string;
  votes: string[]; // userIds
}

export interface PostComment {
  id: string;
  authorId: string;
  authorHandle: string;
  authorName: string;
  authorAvatar?: string;
  authorAvatarShape?: AvatarShape;
  authorColor: string;
  text: string;
  createdAt: number;
}

export interface PostAttachment {
  name: string;
  mimeType: string;
  size: number;
  dataUrl: string;
}

export interface ProfilePost {
  id: string;
  authorId: string;
  type: 'text' | 'poll' | 'file';
  title?: string;
  text: string;
  pollQuestion?: string;
  pollOptions?: PollOption[];
  attachment?: PostAttachment;
  likes: string[]; // userIds
  comments: PostComment[];
  createdAt: number;
}

export interface PublicUserProfile {
  id: string;
  handle: string; // immutable @handle
  displayName: string;
  bio: string;
  avatar: string;
  avatarShape: AvatarShape;
  avatarAdjust: ImageAdjust;
  cover: string;
  coverAdjust: ImageAdjust;
  color: string;
  themePreference?: string;
  createdAt: number;
}

export function normalizeHandle(raw: string): { ok: true; handle: string } | { ok: false; error: string } {
  const trimmed = String(raw || '').trim();
  const stripped = trimmed.startsWith('@') ? trimmed.slice(1) : trimmed;
  const lower = stripped.toLowerCase();
  if (lower.length < 3 || lower.length > 24) {
    return { ok: false, error: 'O @ precisa ter entre 3 e 24 caracteres.' };
  }
  if (!/^[a-z0-9][a-z0-9._]*$/.test(lower)) {
    return { ok: false, error: 'Use apenas letras minúsculas, números, ponto ou underline no @.' };
  }
  return { ok: true, handle: '@' + lower };
}

export function validatePassword(password: string): { ok: true } | { ok: false; error: string } {
  const pw = String(password || '');
  if (pw.length < 6) {
    return { ok: false, error: 'A senha precisa ter pelo menos 6 caracteres.' };
  }
  if (pw.length > 128) {
    return { ok: false, error: 'A senha é longa demais (máximo 128 caracteres).' };
  }
  return { ok: true };
}

export function generateUniqueUserId(existingIds: Set<string> | string[] = []): string {
  const set = existingIds instanceof Set ? existingIds : new Set(existingIds);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = 'WX-';
    for (let i = 0; i < 6; i++) {
      code += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    if (!set.has(code)) return code;
  }
  return 'WX-' + Date.now().toString(36).toUpperCase().slice(-6);
}

export function pickUserColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return USER_CURSOR_PALETTE[hash % USER_CURSOR_PALETTE.length];
}

export function clampImageAdjust(adj?: Partial<ImageAdjust> | null): ImageAdjust {
  const zoom = Number(adj?.zoom);
  const x = Number(adj?.x);
  const y = Number(adj?.y);
  return {
    zoom: Number.isFinite(zoom) ? Math.min(3, Math.max(1, Number(zoom.toFixed(2)))) : 1,
    x: Number.isFinite(x) ? Math.min(100, Math.max(0, Math.round(x))) : 50,
    y: Number.isFinite(y) ? Math.min(100, Math.max(0, Math.round(y))) : 50,
  };
}

export function upsertAccountSlot(
  currentSlots: string[],
  accountId: string,
  maxSlots = MAX_SAVED_ACCOUNTS
): { ok: true; slots: string[] } | { ok: false; error: string } {
  const cleaned = currentSlots.filter((id) => typeof id === 'string' && id.length > 0);
  if (cleaned.includes(accountId)) {
    return { ok: true, slots: [accountId, ...cleaned.filter((id) => id !== accountId)] };
  }
  if (cleaned.length >= maxSlots) {
    return {
      ok: false,
      error: `Limite de ${maxSlots} contas salvas no aplicativo atingido. Remova ou saia de uma conta para adicionar outra.`,
    };
  }
  return { ok: true, slots: [accountId, ...cleaned] };
}

export function removeAccountSlot(currentSlots: string[], accountId: string): string[] {
  return currentSlots.filter((id) => id !== accountId);
}

export function canEditDocument(role: CollabRole | null | undefined): boolean {
  return role === 'host' || role === 'editor';
}

export function canManagePermissions(role: CollabRole | null | undefined): boolean {
  return role === 'host';
}

export function canViewDocument(role: CollabRole | null | undefined): boolean {
  return role === 'host' || role === 'editor' || role === 'viewer';
}

export function canSendChat(role: CollabRole | null | undefined, guest?: Pick<GuestPermission, 'canChat'> | null): boolean {
  if (role === 'host') return true;
  if (!role || !guest) return false;
  return guest.canChat !== false;
}

export function canPostPageComment(
  role: CollabRole | null | undefined,
  guest?: Pick<GuestPermission, 'canComment'> | null
): boolean {
  if (role === 'host') return true;
  if (!role || !guest) return false;
  return guest.canComment !== false;
}

export function voteOnPoll(options: PollOption[], optionId: string, userId: string): PollOption[] {
  const targetExists = options.some((opt) => opt.id === optionId);
  if (!targetExists) return options;
  return options.map((opt) => {
    const withoutUser = opt.votes.filter((id) => id !== userId);
    if (opt.id === optionId) {
      return { ...opt, votes: [...withoutUser, userId] };
    }
    return { ...opt, votes: withoutUser };
  });
}

export function computePollStats(options: PollOption[], viewerUserId?: string) {
  const totalVotes = options.reduce((acc, opt) => acc + opt.votes.length, 0);
  const items = options.map((opt) => {
    const count = opt.votes.length;
    const percent = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
    const votedByViewer = viewerUserId ? opt.votes.includes(viewerUserId) : false;
    return { id: opt.id, label: opt.label, count, percent, votedByViewer };
  });
  return { totalVotes, items };
}

export function appendEditHistory(
  entries: EditHistoryEntry[],
  next: EditHistoryEntry,
  maxEntries = 500
): EditHistoryEntry[] {
  const list = Array.isArray(entries) ? [...entries] : [];
  const head = list[0];
  if (
    head &&
    head.userId === next.userId &&
    head.pageId === next.pageId &&
    head.blockId &&
    head.blockId === next.blockId &&
    head.action === 'edit_block' &&
    next.action === 'edit_block' &&
    next.timestamp - head.timestamp < 8000
  ) {
    list[0] = next;
    return list.slice(0, maxEntries);
  }
  return [next, ...list].slice(0, maxEntries);
}

export function sanitizeMediaUrl(url: string): string {
  const val = String(url || '').trim();
  if (!val) return '';
  if (val.startsWith('http://') || val.startsWith('https://') || val.startsWith('/')) {
    return val;
  }
  if (/^data:(image\/(png|jpeg|jpg|gif|webp)|application\/pdf|text\/plain|application\/json);base64,/i.test(val)) {
    return val;
  }
  return '';
}

export function normalizeAvatarShape(shape: unknown): AvatarShape {
  if (shape === 'squircle' || shape === 'rounded' || shape === 'hex' || shape === 'circle') {
    return shape;
  }
  return 'circle';
}

export function isSafeGradientCss(css: string): boolean {
  const val = String(css || '').trim();
  if (!val || val.length > 1000) return false;
  if (/[;{}<>\\]/.test(val)) return false;
  if (/url\s*\(|expression\s*\(|javascript:|data:|@import/i.test(val)) return false;
  if (!/^(linear-gradient|radial-gradient|conic-gradient)\(/i.test(val)) return false;
  return /^[a-z0-9#%,.\s()+\-]+$/i.test(val);
}

export function sanitizeProfileVisual(val: string): string {
  const trimmed = String(val || '').trim();
  if (!trimmed) return '';
  if (isSafeGradientCss(trimmed)) return trimmed;
  return sanitizeMediaUrl(trimmed);
}

function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360;
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const ln = Math.max(0, Math.min(100, l)) / 100;
  const a = sn * Math.min(ln, 1 - ln);
  const f = (n: number) => {
    const k = (n + hn / 30) % 12;
    const color = ln - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

export function generateRandomGradient(
  style: GradientStyleType | 'random' = 'random'
): { css: string; style: GradientStyleType; colors: string[] } {
  const styles: GradientStyleType[] = ['linear', 'radial', 'conic', 'mesh', 'aurora'];
  const pickedStyle: GradientStyleType =
    style === 'random' ? styles[Math.floor(Math.random() * styles.length)] : style;

  const baseHue = Math.floor(Math.random() * 360);
  const spread = (35 + Math.floor(Math.random() * 55)) * (Math.random() < 0.5 ? 1 : -1);
  const c1 = hslToHex(baseHue, 68 + Math.floor(Math.random() * 22), 26 + Math.floor(Math.random() * 14));
  const c2 = hslToHex(baseHue + spread, 74 + Math.floor(Math.random() * 20), 48 + Math.floor(Math.random() * 14));
  const c3 = hslToHex(baseHue + spread * 2.1, 78 + Math.floor(Math.random() * 18), 60 + Math.floor(Math.random() * 14));
  const c4 = hslToHex(baseHue + 165, 65 + Math.floor(Math.random() * 20), 42 + Math.floor(Math.random() * 14));
  const angle = Math.floor(Math.random() * 24) * 15;

  let css = '';
  switch (pickedStyle) {
    case 'radial':
      css = `radial-gradient(circle at ${25 + Math.floor(Math.random() * 50)}% ${25 + Math.floor(Math.random() * 50)}%, ${c3} 0%, ${c2} 45%, ${c1} 100%)`;
      break;
    case 'conic':
      css = `conic-gradient(from ${angle}deg at 50% 50%, ${c1}, ${c2}, ${c3}, ${c4}, ${c1})`;
      break;
    case 'mesh':
      css = `radial-gradient(circle at 18% 22%, ${c3} 0%, transparent 58%), radial-gradient(circle at 82% 28%, ${c4} 0%, transparent 56%), radial-gradient(circle at 52% 88%, ${c2} 0%, transparent 62%), linear-gradient(${angle}deg, ${c1} 0%, ${c2} 100%)`;
      break;
    case 'aurora':
      css = `linear-gradient(${angle}deg, ${c1} 0%, ${c2} 36%, ${c3} 70%, ${c4} 100%)`;
      break;
    case 'linear':
    default:
      css = `linear-gradient(${angle}deg, ${c1} 0%, ${c2} 52%, ${c3} 100%)`;
      break;
  }

  return { css, style: pickedStyle, colors: [c1, c2, c3] };
}

export function shouldAcceptRoomRevision(currentRev: number, incomingRev: number): boolean {
  if (!Number.isFinite(incomingRev) || incomingRev <= 0) return true;
  if (!Number.isFinite(currentRev) || currentRev <= 0) return true;
  return incomingRev >= currentRev;
}

export interface WorkspaceLike {
  pages?: Record<string, { id: string; updatedAt?: number; [key: string]: unknown }>;
  folders?: Array<{ id: string; [key: string]: unknown }>;
  workspaces?: Array<{ id: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

export function mergeOfflineWorkspaceSync(
  serverWs: WorkspaceLike | null | undefined,
  offlineWs: WorkspaceLike | null | undefined,
  offlineSavedAt: number,
  serverSavedAt: number
): WorkspaceLike {
  if (!serverWs || !serverWs.pages) return offlineWs || {};
  if (!offlineWs || !offlineWs.pages) return serverWs;

  const base = offlineSavedAt >= serverSavedAt ? { ...serverWs, ...offlineWs } : { ...offlineWs, ...serverWs };
  const mergedPages: Record<string, { id: string; updatedAt?: number; [key: string]: unknown }> = {
    ...(serverWs.pages || {}),
  };

  for (const [pageId, offPage] of Object.entries(offlineWs.pages || {})) {
    const srvPage = mergedPages[pageId];
    if (!srvPage || (offPage.updatedAt || 0) >= (srvPage.updatedAt || 0)) {
      mergedPages[pageId] = offPage;
    }
  }

  const folderMap = new Map<string, { id: string; [key: string]: unknown }>();
  for (const f of serverWs.folders || []) folderMap.set(f.id, f);
  for (const f of offlineWs.folders || []) folderMap.set(f.id, f);

  const wsMap = new Map<string, { id: string; [key: string]: unknown }>();
  for (const w of serverWs.workspaces || []) wsMap.set(w.id, w);
  for (const w of offlineWs.workspaces || []) wsMap.set(w.id, w);

  return {
    ...base,
    pages: mergedPages,
    folders: Array.from(folderMap.values()),
    workspaces: Array.from(wsMap.values()),
  };
}
