import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AvatarShape,
  EditHistoryEntry,
  GuestPermission,
  ImageAdjust,
  ProfilePost,
  PublicUserProfile,
} from '../src/lib/domain.ts';
import {
  clampImageAdjust,
  generateUniqueUserId,
  normalizeAvatarShape,
  pickUserColor,
} from '../src/lib/domain.ts';

export interface FriendEntry {
  userId: string;
  favorite: boolean;
  addedAt: number;
}

export interface FriendRequestItem {
  id: string;
  fromUserId: string;
  toUserId: string;
  createdAt: number;
}

export interface NotificationItem {
  id: string;
  type: 'friend_request' | 'friend_accepted' | 'project_invite' | 'post_like' | 'post_comment' | 'system';
  title: string;
  body: string;
  fromUserId?: string;
  roomId?: string;
  postId?: string;
  read: boolean;
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  userId: string;
  handle: string;
  displayName: string;
  color: string;
  text: string;
  createdAt: number;
}

export interface RoomSnapshot {
  id: string;
  label: string;
  createdAt: number;
  byName: string;
  pageData: Record<string, unknown>;
}

export interface HostRoom {
  roomId: string;
  hostUserId: string;
  pageId: string;
  pageTitle: string;
  isHosting: boolean;
  projectData: Record<string, unknown>;
  guests: Record<string, GuestPermission>;
  chatMessages: ChatMessage[];
  editHistory: EditHistoryEntry[];
  snapshots: RoomSnapshot[];
  rev: number;
  updatedAt: number;
}

export interface UserRecord extends PublicUserProfile {
  passwordHash: string;
  workspaceData: Record<string, unknown> | null;
  workspaceUpdatedAt: number;
  editHistory: EditHistoryEntry[];
  friends: FriendEntry[];
  notifications: NotificationItem[];
}

export interface DatabaseSchema {
  users: Record<string, UserRecord>;
  friendRequests: FriendRequestItem[];
  posts: ProfilePost[];
  rooms: Record<string, HostRoom>;
}

const DATA_DIR = path.resolve(process.cwd(), '.worx_data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const SECRET_PATH = path.join(DATA_DIR, 'session_secret.key');

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadOrCreateSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  try {
    ensureDir();
    if (fs.existsSync(SECRET_PATH)) {
      const existing = fs.readFileSync(SECRET_PATH, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SECRET_PATH, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = loadOrCreateSessionSecret();

function defaultDb(): DatabaseSchema {
  return {
    users: {},
    friendRequests: [],
    posts: [],
    rooms: {},
  };
}

class PersistentStore {
  db: DatabaseSchema;
  private savePending = false;
  private saving = false;

  constructor() {
    ensureDir();
    this.db = this.loadFromDisk();
  }

  private loadFromDisk(): DatabaseSchema {
    try {
      if (!fs.existsSync(DB_PATH)) return defaultDb();
      const raw = fs.readFileSync(DB_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
      return {
        users: parsed.users || {},
        friendRequests: parsed.friendRequests || [],
        posts: parsed.posts || [],
        rooms: parsed.rooms || {},
      };
    } catch {
      return defaultDb();
    }
  }

  save() {
    this.savePending = true;
    if (this.saving) return;
    this.flush();
  }

  private flush() {
    if (!this.savePending) return;
    this.saving = true;
    this.savePending = false;
    try {
      ensureDir();
      const tmp = DB_PATH + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.db), 'utf8');
      fs.renameSync(tmp, DB_PATH);
    } catch (err) {
      console.error('[WorxStore] Failed to persist db:', err);
    } finally {
      this.saving = false;
      if (this.savePending) {
        setImmediate(() => this.flush());
      }
    }
  }

  hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
  }

  verifyPassword(password: string, storedHash: string): boolean {
    const [salt, hex] = String(storedHash || '').split(':');
    if (!salt || !hex) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  isPasswordTaken(password: string, excludeUserId?: string): boolean {
    for (const user of Object.values(this.db.users)) {
      if (excludeUserId && user.id === excludeUserId) continue;
      if (this.verifyPassword(password, user.passwordHash)) {
        return true;
      }
    }
    return false;
  }

  signToken(userId: string): string {
    const payload = Buffer.from(
      JSON.stringify({ uid: userId, iat: Date.now(), nonce: crypto.randomBytes(8).toString('hex') })
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  verifyToken(token: string): string | null {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { uid?: string };
      if (!parsed.uid || !this.db.users[parsed.uid]) return null;
      return parsed.uid;
    } catch {
      return null;
    }
  }

  findUserByHandle(handle: string): UserRecord | undefined {
    const target = handle.toLowerCase();
    return Object.values(this.db.users).find((u) => u.handle.toLowerCase() === target);
  }

  findUserByIdentifier(identifier: string): UserRecord | undefined {
    const clean = String(identifier || '').trim();
    if (!clean) return undefined;
    if (this.db.users[clean.toUpperCase()]) return this.db.users[clean.toUpperCase()];
    if (this.db.users[clean]) return this.db.users[clean];
    const normalized = clean.startsWith('@') ? clean.toLowerCase() : '@' + clean.toLowerCase();
    return this.findUserByHandle(normalized);
  }

  toPublicProfile(user: UserRecord): PublicUserProfile {
    return {
      id: user.id,
      handle: user.handle,
      displayName: user.displayName,
      bio: user.bio,
      avatar: user.avatar,
      avatarShape: normalizeAvatarShape(user.avatarShape),
      avatarAdjust: clampImageAdjust(user.avatarAdjust),
      cover: user.cover,
      coverAdjust: clampImageAdjust(user.coverAdjust),
      color: user.color,
      themePreference: user.themePreference || 'dark',
      createdAt: user.createdAt,
    };
  }

  createUser(params: {
    handle: string;
    password: string;
    displayName: string;
    color?: string;
    initialWorkspace?: Record<string, unknown> | null;
  }): UserRecord {
    const id = generateUniqueUserId(Object.keys(this.db.users));
    const user: UserRecord = {
      id,
      handle: params.handle,
      passwordHash: this.hashPassword(params.password),
      displayName: params.displayName.trim() || params.handle.slice(1),
      bio: 'Criando ideias e projetos no WorxStudios.',
      avatar: '',
      avatarShape: 'circle',
      avatarAdjust: { zoom: 1, x: 50, y: 50 },
      cover: 'linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #334155 100%)',
      coverAdjust: { zoom: 1, x: 50, y: 50 },
      color: params.color || pickUserColor(params.handle),
      themePreference: 'dark',
      createdAt: Date.now(),
      workspaceData: params.initialWorkspace || null,
      workspaceUpdatedAt: Date.now(),
      editHistory: [],
      friends: [],
      notifications: [
        {
          id: 'notif_' + crypto.randomBytes(6).toString('hex'),
          type: 'system',
          title: 'Bem-vindo ao WorxStudios',
          body: `Seu ID único para convites é ${id}. Compartilhe com amigos para colaborar ao vivo!`,
          read: false,
          createdAt: Date.now(),
        },
      ],
    };
    this.db.users[id] = user;
    this.save();
    return user;
  }

  updateUserProfile(
    userId: string,
    patch: {
      displayName?: string;
      bio?: string;
      avatar?: string;
      avatarShape?: AvatarShape;
      avatarAdjust?: Partial<ImageAdjust>;
      cover?: string;
      coverAdjust?: Partial<ImageAdjust>;
      color?: string;
      themePreference?: string;
    }
  ): UserRecord | null {
    const user = this.db.users[userId];
    if (!user) return null;
    if (typeof patch.displayName === 'string' && patch.displayName.trim()) {
      user.displayName = patch.displayName.trim().slice(0, 60);
    }
    if (typeof patch.bio === 'string') {
      user.bio = patch.bio.slice(0, 400);
    }
    if (typeof patch.avatar === 'string') {
      user.avatar = patch.avatar;
    }
    if (patch.avatarShape) {
      user.avatarShape = normalizeAvatarShape(patch.avatarShape);
    }
    if (patch.avatarAdjust) {
      user.avatarAdjust = clampImageAdjust(patch.avatarAdjust);
    }
    if (typeof patch.cover === 'string') {
      user.cover = patch.cover;
    }
    if (patch.coverAdjust) {
      user.coverAdjust = clampImageAdjust(patch.coverAdjust);
    }
    if (typeof patch.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(patch.color)) {
      user.color = patch.color;
    }
    if (typeof patch.themePreference === 'string') {
      user.themePreference = patch.themePreference;
    }
    // Sync author snapshot on posts, comments, and rooms authored by this user
    for (const post of this.db.posts) {
      for (const c of post.comments) {
        if (c.authorId === userId) {
          c.authorName = user.displayName;
          c.authorAvatar = user.avatar;
          c.authorAvatarShape = normalizeAvatarShape(user.avatarShape);
          c.authorColor = user.color;
        }
      }
    }
    for (const room of Object.values(this.db.rooms)) {
      if (room.guests[userId]) {
        room.guests[userId].displayName = user.displayName;
        room.guests[userId].avatar = user.avatar;
        room.guests[userId].avatarShape = normalizeAvatarShape(user.avatarShape);
        room.guests[userId].color = user.color;
      }
    }
    this.save();
    return user;
  }

  addNotification(userId: string, item: Omit<NotificationItem, 'id' | 'read' | 'createdAt'>): NotificationItem | null {
    const user = this.db.users[userId];
    if (!user) return null;
    const notif: NotificationItem = {
      ...item,
      id: 'notif_' + crypto.randomBytes(6).toString('hex'),
      read: false,
      createdAt: Date.now(),
    };
    user.notifications.unshift(notif);
    if (user.notifications.length > 100) {
      user.notifications = user.notifications.slice(0, 100);
    }
    this.save();
    return notif;
  }

  deleteUserAccount(userId: string) {
    delete this.db.users[userId];
    for (const u of Object.values(this.db.users)) {
      u.friends = u.friends.filter((f) => f.userId !== userId);
      u.notifications = u.notifications.filter((n) => n.fromUserId !== userId);
    }
    this.db.friendRequests = this.db.friendRequests.filter(
      (r) => r.fromUserId !== userId && r.toUserId !== userId
    );
    this.db.posts = this.db.posts.filter((p) => p.authorId !== userId);
    for (const post of this.db.posts) {
      post.likes = post.likes.filter((id) => id !== userId);
      post.comments = post.comments.filter((c) => c.authorId !== userId);
    }
    for (const [roomId, room] of Object.entries(this.db.rooms)) {
      if (room.hostUserId === userId) {
        delete this.db.rooms[roomId];
      } else {
        delete room.guests[userId];
      }
    }
    this.save();
  }
}

export const store = new PersistentStore();
