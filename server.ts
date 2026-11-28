import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  MAX_SAVED_ACCOUNTS,
  appendEditHistory,
  canEditDocument,
  canManagePermissions,
  canSendChat,
  computePollStats,
  mergeOfflineWorkspaceSync,
  normalizeAvatarShape,
  normalizeHandle,
  sanitizeMediaUrl,
  sanitizeProfileVisual,
  upsertAccountSlot,
  validatePassword,
  voteOnPoll,
} from './src/lib/domain.ts';
import type { CollabRole, EditHistoryEntry, PollOption, ProfilePost } from './src/lib/domain.ts';
import { store } from './server/store.ts';
import type { HostRoom, NotificationItem, UserRecord } from './server/store.ts';

dotenv.config();

interface VaultCookie {
  activeUserId: string | null;
  tokens: Record<string, string>;
  order: string[];
}

interface AuthedRequest extends Request {
  authUser?: UserRecord;
  authVault?: VaultCookie;
}

const VAULT_COOKIE_NAME = 'wx_vault';

function parseCookies(req: http.IncomingMessage): Record<string, string> {
  const header = req.headers.cookie || '';
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function readVaultCookie(req: http.IncomingMessage): VaultCookie {
  const cookies = parseCookies(req);
  const raw = cookies[VAULT_COOKIE_NAME];
  if (!raw) return { activeUserId: null, tokens: {}, order: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<VaultCookie>;
    const validTokens: Record<string, string> = {};
    const validOrder: string[] = [];
    for (const uid of parsed.order || Object.keys(parsed.tokens || {})) {
      const tok = parsed.tokens?.[uid];
      if (!tok) continue;
      const verifiedUid = store.verifyToken(tok);
      if (verifiedUid && verifiedUid === uid && store.db.users[uid]) {
        validTokens[uid] = tok;
        if (!validOrder.includes(uid)) validOrder.push(uid);
      }
    }
    const active =
      parsed.activeUserId && validTokens[parsed.activeUserId]
        ? parsed.activeUserId
        : validOrder[0] || null;
    return {
      activeUserId: active,
      tokens: validTokens,
      order: validOrder.slice(0, MAX_SAVED_ACCOUNTS),
    };
  } catch {
    return { activeUserId: null, tokens: {}, order: [] };
  }
}

function writeVaultCookie(req: Request, res: Response, vault: VaultCookie) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const serialized = encodeURIComponent(JSON.stringify(vault));
  const attrs = [
    `${VAULT_COOKIE_NAME}=${serialized}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${60 * 60 * 24 * 30}`,
  ];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function resolveUserFromRequest(req: Request): { user: UserRecord | null; vault: VaultCookie } {
  const vault = readVaultCookie(req);
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const uid = store.verifyToken(token);
    if (uid && store.db.users[uid]) {
      return { user: store.db.users[uid], vault };
    }
  }
  if (vault.activeUserId && store.db.users[vault.activeUserId]) {
    return { user: store.db.users[vault.activeUserId], vault };
  }
  return { user: null, vault };
}

function requireAuth(req: AuthedRequest, res: Response, next: () => void) {
  const { user, vault } = resolveUserFromRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Autenticação necessária.' });
    return;
  }
  req.authUser = user;
  req.authVault = vault;
  next();
}

function getRoomRole(room: HostRoom, userId: string): CollabRole | null {
  if (room.hostUserId === userId) return 'host';
  const guest = room.guests[userId];
  if (!guest) return null;
  return guest.role;
}

function hydratePost(post: ProfilePost, viewerId?: string) {
  const author = store.db.users[post.authorId];
  const pollStats =
    post.type === 'poll' && post.pollOptions
      ? computePollStats(post.pollOptions, viewerId)
      : null;
  return {
    ...post,
    author: author ? store.toPublicProfile(author) : null,
    likeCount: post.likes.length,
    likedByViewer: viewerId ? post.likes.includes(viewerId) : false,
    pollStats,
  };
}

function buildSessionPayload(user: UserRecord, vault: VaultCookie, bearerToken?: string) {
  const savedAccounts = vault.order
    .map((uid) => store.db.users[uid])
    .filter((u): u is UserRecord => Boolean(u))
    .map((u) => store.toPublicProfile(u));

  const friends = user.friends
    .map((f) => {
      const friendUser = store.db.users[f.userId];
      if (!friendUser) return null;
      return {
        ...store.toPublicProfile(friendUser),
        favorite: f.favorite,
        addedAt: f.addedAt,
      };
    })
    .filter(Boolean);

  const incomingRequests = store.db.friendRequests
    .filter((r) => r.toUserId === user.id)
    .map((r) => {
      const fromUser = store.db.users[r.fromUserId];
      return fromUser ? { id: r.id, createdAt: r.createdAt, user: store.toPublicProfile(fromUser) } : null;
    })
    .filter(Boolean);

  const outgoingRequests = store.db.friendRequests
    .filter((r) => r.fromUserId === user.id)
    .map((r) => {
      const toUser = store.db.users[r.toUserId];
      return toUser ? { id: r.id, createdAt: r.createdAt, user: store.toPublicProfile(toUser) } : null;
    })
    .filter(Boolean);

  const rooms = Object.values(store.db.rooms)
    .filter((r) => r.hostUserId === user.id || Boolean(r.guests[user.id]))
    .map((r) => summarizeRoom(r, user.id));

  return {
    user: {
      ...store.toPublicProfile(user),
      workspaceUpdatedAt: user.workspaceUpdatedAt,
      notifications: user.notifications,
      editHistory: user.editHistory,
    },
    workspaceData: user.workspaceData,
    savedAccounts,
    friends,
    incomingRequests,
    outgoingRequests,
    rooms,
    wsToken: bearerToken || vault.tokens[user.id] || store.signToken(user.id),
  };
}

function summarizeRoom(room: HostRoom, viewerId: string) {
  const host = store.db.users[room.hostUserId];
  return {
    roomId: room.roomId,
    hostUserId: room.hostUserId,
    hostProfile: host ? store.toPublicProfile(host) : null,
    pageId: room.pageId,
    pageTitle: room.pageTitle,
    isHosting: room.isHosting,
    role: getRoomRole(room, viewerId),
    guests: Object.values(room.guests),
    chatCount: room.chatMessages.length,
    rev: room.rev || 1,
    updatedAt: room.updatedAt,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '50mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  // Live WebSocket Presence & Push Notification Maps
  const userSockets = new Map<string, Set<WebSocket>>();
  const roomSockets = new Map<string, Map<WebSocket, { userId: string; displayName: string; handle: string; color: string }>>();

  function sendWs(ws: WebSocket, payload: Record<string, unknown>) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function pushToUser(userId: string, payload: Record<string, unknown>) {
    const sockets = userSockets.get(userId);
    if (!sockets) return;
    for (const ws of sockets) {
      sendWs(ws, payload);
    }
  }

  function broadcastToAllUsers(payload: Record<string, unknown>) {
    for (const sockets of userSockets.values()) {
      for (const ws of sockets) {
        sendWs(ws, payload);
      }
    }
  }

  function notifyAndPush(userId: string, item: Omit<NotificationItem, 'id' | 'read' | 'createdAt'>) {
    const notif = store.addNotification(userId, item);
    if (notif) {
      pushToUser(userId, { type: 'notify:push', notification: notif });
    }
    return notif;
  }

  function broadcastToRoom(roomId: string, payload: Record<string, unknown>, excludeWs?: WebSocket) {
    const map = roomSockets.get(roomId);
    if (!map) return;
    for (const ws of map.keys()) {
      if (excludeWs && ws === excludeWs) continue;
      sendWs(ws, payload);
    }
  }

  function getRoomOnlineUsers(roomId: string) {
    const map = roomSockets.get(roomId);
    if (!map) return [];
    const seen = new Map<string, { userId: string; displayName: string; handle: string; color: string }>();
    for (const meta of map.values()) {
      seen.set(meta.userId, meta);
    }
    return Array.from(seen.values());
  }

  function broadcastRoomPresence(roomId: string) {
    const room = store.db.rooms[roomId];
    if (!room) return;
    broadcastToRoom(roomId, {
      type: 'room:presence',
      roomId,
      isHosting: room.isHosting,
      onlineUsers: getRoomOnlineUsers(roomId),
      guests: Object.values(room.guests),
    });
  }

  // Keep WebSocket connections healthy & prune dead sockets automatically
  const wsAliveMap = new WeakMap<WebSocket, boolean>();
  const wsHeartbeatTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (wsAliveMap.get(ws) === false) {
        try {
          ws.terminate();
        } catch {
          // Ignore
        }
        continue;
      }
      wsAliveMap.set(ws, false);
      try {
        ws.ping();
      } catch {
        // Ignore
      }
    }
  }, 25000);
  wss.on('close', () => clearInterval(wsHeartbeatTimer));

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', 'http://localhost');
    const queryToken = url.searchParams.get('token') || '';
    let userId = queryToken ? store.verifyToken(queryToken) : null;
    if (!userId) {
      const vault = readVaultCookie(req);
      if (vault.activeUserId) userId = vault.activeUserId;
    }

    if (!userId || !store.db.users[userId]) {
      sendWs(ws, { type: 'auth:error', message: 'Sessão inválida.' });
      ws.close();
      return;
    }

    const authedUid = userId;
    wsAliveMap.set(ws, true);
    ws.on('pong', () => wsAliveMap.set(ws, true));

    if (!userSockets.has(authedUid)) userSockets.set(authedUid, new Set());
    userSockets.get(authedUid)!.add(ws);

    let joinedRoomId: string | null = null;

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, any>;
        if (msg.type === 'ping') {
          wsAliveMap.set(ws, true);
          sendWs(ws, { type: 'pong', ts: Date.now() });
          return;
        }
        const user = store.db.users[authedUid];
        if (!user) return;

        if (msg.type === 'room:join') {
          const roomId = String(msg.roomId || '');
          const room = store.db.rooms[roomId];
          if (!room) {
            sendWs(ws, { type: 'room:error', message: 'Sala colaborativa não encontrada.' });
            return;
          }
          const role = getRoomRole(room, authedUid);
          if (!role) {
            sendWs(ws, { type: 'room:error', message: 'Você não tem permissão para acessar este projeto.' });
            return;
          }
          if (!room.isHosting && role !== 'host') {
            sendWs(ws, {
              type: 'room:error',
              message: 'O servidor do anfitrião está pausado no momento.',
            });
            return;
          }

          if (joinedRoomId && joinedRoomId !== roomId) {
            roomSockets.get(joinedRoomId)?.delete(ws);
            broadcastRoomPresence(joinedRoomId);
          }

          joinedRoomId = roomId;
          if (!roomSockets.has(roomId)) roomSockets.set(roomId, new Map());
          roomSockets.get(roomId)!.set(ws, {
            userId: user.id,
            displayName: user.displayName,
            handle: user.handle,
            color: user.color,
          });

          if (room.guests[user.id]) {
            room.guests[user.id].online = true;
            room.guests[user.id].displayName = user.displayName;
            room.guests[user.id].color = user.color;
            room.guests[user.id].avatar = user.avatar;
          }

          sendWs(ws, {
            type: 'room:state',
            room: {
              ...summarizeRoom(room, authedUid),
              projectData: room.projectData,
              chatMessages: room.chatMessages,
              editHistory: room.editHistory,
              snapshots: room.snapshots,
              onlineUsers: getRoomOnlineUsers(roomId),
            },
          });
          broadcastRoomPresence(roomId);
          return;
        }

        if (msg.type === 'room:leave') {
          const rid = String(msg.roomId || joinedRoomId || '');
          if (rid && roomSockets.has(rid)) {
            roomSockets.get(rid)!.delete(ws);
            const room = store.db.rooms[rid];
            if (room?.guests[authedUid]) {
              room.guests[authedUid].online = false;
            }
            broadcastRoomPresence(rid);
          }
          if (joinedRoomId === rid) joinedRoomId = null;
          return;
        }

        if (msg.type === 'cursor:move') {
          const rid = String(msg.roomId || joinedRoomId || '');
          const room = store.db.rooms[rid];
          if (!room || !getRoomRole(room, authedUid)) return;
          broadcastToRoom(
            rid,
            {
              type: 'cursor:update',
              roomId: rid,
              userId: user.id,
              displayName: user.displayName,
              handle: user.handle,
              color: user.color,
              x: Number(msg.x) || 0,
              y: Number(msg.y) || 0,
              blockId: msg.blockId ? String(msg.blockId) : null,
              pageId: msg.pageId ? String(msg.pageId) : room.pageId,
            },
            ws
          );
          return;
        }

        if (msg.type === 'doc:delta') {
          const rid = String(msg.roomId || joinedRoomId || '');
          const room = store.db.rooms[rid];
          if (!room) return;
          const role = getRoomRole(room, authedUid);
          if (!canEditDocument(role)) {
            sendWs(ws, {
              type: 'permission:denied',
              message: 'Sua permissão atual é apenas Visualizar.',
            });
            return;
          }
          if (!room.isHosting && role !== 'host') {
            sendWs(ws, { type: 'room:error', message: 'Servidor do anfitrião desligado.' });
            return;
          }

          if (msg.projectData && typeof msg.projectData === 'object') {
            room.projectData = msg.projectData as Record<string, unknown>;
            if (typeof room.projectData.title === 'string') {
              room.pageTitle = room.projectData.title;
            }
            room.rev = (room.rev || 1) + 1;
            room.updatedAt = Date.now();
          }

          const entry: EditHistoryEntry = {
            id: 'hist_' + crypto.randomBytes(6).toString('hex'),
            pageId: room.pageId,
            pageTitle: room.pageTitle || 'Sem título',
            blockId: msg.blockId ? String(msg.blockId) : undefined,
            action: msg.action || 'edit_block',
            summary: String(msg.summary || 'Editou o documento').slice(0, 140),
            userId: user.id,
            handle: user.handle,
            displayName: user.displayName,
            color: user.color,
            timestamp: Date.now(),
          };
          room.editHistory = appendEditHistory(room.editHistory, entry);
          store.save();

          broadcastToRoom(
            rid,
            {
              type: 'doc:sync',
              roomId: rid,
              rev: room.rev,
              byUserId: user.id,
              byName: user.displayName,
              byColor: user.color,
              projectData: room.projectData,
              editHistory: room.editHistory,
              updatedAt: room.updatedAt,
            },
            ws
          );
          // Also echo updated editHistory to sender
          sendWs(ws, {
            type: 'history:update',
            roomId: rid,
            rev: room.rev,
            editHistory: room.editHistory,
          });
          return;
        }

        if (msg.type === 'chat:send') {
          const rid = String(msg.roomId || joinedRoomId || '');
          const room = store.db.rooms[rid];
          if (!room) return;
          const role = getRoomRole(room, authedUid);
          if (!canSendChat(role, room.guests[authedUid])) {
            sendWs(ws, { type: 'permission:denied', message: 'Chat desativado para sua conta.' });
            return;
          }
          const text = String(msg.text || '').trim().slice(0, 1000);
          if (!text) return;

          const chatMsg = {
            id: 'chat_' + crypto.randomBytes(6).toString('hex'),
            roomId: rid,
            userId: user.id,
            handle: user.handle,
            displayName: user.displayName,
            color: user.color,
            text,
            createdAt: Date.now(),
          };
          room.chatMessages.push(chatMsg);
          if (room.chatMessages.length > 300) {
            room.chatMessages = room.chatMessages.slice(-300);
          }
          store.save();

          broadcastToRoom(rid, {
            type: 'chat:message',
            roomId: rid,
            message: chatMsg,
          });
          return;
        }

        if (msg.type === 'snapshot:create') {
          const rid = String(msg.roomId || joinedRoomId || '');
          const room = store.db.rooms[rid];
          if (!room || !canEditDocument(getRoomRole(room, authedUid))) return;
          const snap = {
            id: 'snap_' + crypto.randomBytes(5).toString('hex'),
            label: String(msg.label || `Versão por ${user.displayName}`),
            createdAt: Date.now(),
            byName: user.displayName,
            pageData: JSON.parse(JSON.stringify(room.projectData)),
          };
          room.snapshots.unshift(snap);
          room.snapshots = room.snapshots.slice(0, 30);
          store.save();
          broadcastToRoom(rid, { type: 'snapshots:update', roomId: rid, snapshots: room.snapshots });
          return;
        }

        if (msg.type === 'snapshot:restore') {
          const rid = String(msg.roomId || joinedRoomId || '');
          const room = store.db.rooms[rid];
          if (!room || !canManagePermissions(getRoomRole(room, authedUid))) return;
          const snap = room.snapshots.find((s) => s.id === msg.snapshotId);
          if (!snap) return;
          room.projectData = JSON.parse(JSON.stringify(snap.pageData));
          room.rev = (room.rev || 1) + 1;
          room.updatedAt = Date.now();
          room.editHistory = appendEditHistory(room.editHistory, {
            id: 'hist_' + crypto.randomBytes(6).toString('hex'),
            pageId: room.pageId,
            pageTitle: room.pageTitle,
            action: 'restore_snapshot',
            summary: `Restaurou snapshot "${snap.label}"`,
            userId: user.id,
            handle: user.handle,
            displayName: user.displayName,
            color: user.color,
            timestamp: Date.now(),
          });
          store.save();
          broadcastToRoom(rid, {
            type: 'doc:sync',
            roomId: rid,
            rev: room.rev,
            byUserId: user.id,
            byName: user.displayName,
            byColor: user.color,
            projectData: room.projectData,
            editHistory: room.editHistory,
            updatedAt: room.updatedAt,
          });
          return;
        }

        if (msg.type === 'webrtc:signal') {
          const targetUserId = String(msg.targetUserId || '');
          if (targetUserId) {
            pushToUser(targetUserId, {
              type: 'webrtc:signal',
              fromUserId: user.id,
              roomId: msg.roomId,
              signal: msg.signal,
            });
          }
        }
      } catch (err) {
        console.error('[WS message error]', err);
      }
    });

    ws.on('close', () => {
      userSockets.get(authedUid)?.delete(ws);
      if (joinedRoomId && roomSockets.has(joinedRoomId)) {
        roomSockets.get(joinedRoomId)!.delete(ws);
        const room = store.db.rooms[joinedRoomId];
        if (room?.guests[authedUid]) {
          room.guests[authedUid].online = false;
        }
        broadcastRoomPresence(joinedRoomId);
      }
    });
  });

  // =========================================================================
  // AUTH & MULTI-ACCOUNT VAULT (UP TO 5 ACCOUNTS)
  // =========================================================================
  app.get('/api/auth/me', (req, res) => {
    const { user, vault } = resolveUserFromRequest(req);
    if (!user) {
      res.json({ authenticated: false, savedAccounts: [] });
      return;
    }
    res.json({
      authenticated: true,
      ...buildSessionPayload(user, vault),
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const vault = readVaultCookie(req);
    const handleCheck = normalizeHandle(req.body?.handle);
    if (!handleCheck.ok) {
      res.status(400).json({ error: handleCheck.error });
      return;
    }
    if (store.findUserByHandle(handleCheck.handle)) {
      res.status(409).json({ error: `O ${handleCheck.handle} já está em uso por outra conta.` });
      return;
    }

    const password = String(req.body?.password || '');
    const pwCheck = validatePassword(password);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }
    if (store.isPasswordTaken(password)) {
      res.status(409).json({
        error: 'Escolha uma senha única exclusiva para esta conta (já utilizada em outra conta).',
      });
      return;
    }

    const slotAttempt = upsertAccountSlot(vault.order, '__pending__', MAX_SAVED_ACCOUNTS);
    if (!slotAttempt.ok) {
      res.status(400).json({ error: slotAttempt.error });
      return;
    }

    const displayName = String(req.body?.displayName || handleCheck.handle.slice(1)).trim().slice(0, 60);
    const user = store.createUser({
      handle: handleCheck.handle,
      password,
      displayName,
      color: typeof req.body?.color === 'string' ? req.body.color : undefined,
      initialWorkspace: req.body?.initialWorkspace || null,
    });

    const token = store.signToken(user.id);
    const nextOrder = upsertAccountSlot(vault.order, user.id, MAX_SAVED_ACCOUNTS);
    const nextVault: VaultCookie = {
      activeUserId: user.id,
      tokens: { ...vault.tokens, [user.id]: token },
      order: nextOrder.ok ? nextOrder.slots : [user.id],
    };
    writeVaultCookie(req, res, nextVault);
    res.status(201).json(buildSessionPayload(user, nextVault, token));
  });

  app.post('/api/auth/login', (req, res) => {
    const vault = readVaultCookie(req);
    const identifier = String(req.body?.identifier || req.body?.handle || '').trim();
    const password = String(req.body?.password || '');
    const user = store.findUserByIdentifier(identifier);
    if (!user || !store.verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: '@, ID ou senha inválidos.' });
      return;
    }

    const nextSlots = upsertAccountSlot(vault.order, user.id, MAX_SAVED_ACCOUNTS);
    if (!nextSlots.ok) {
      res.status(400).json({ error: nextSlots.error });
      return;
    }

    const token = store.signToken(user.id);
    const nextVault: VaultCookie = {
      activeUserId: user.id,
      tokens: { ...vault.tokens, [user.id]: token },
      order: nextSlots.slots,
    };
    writeVaultCookie(req, res, nextVault);
    res.json(buildSessionPayload(user, nextVault, token));
  });

  app.post('/api/auth/switch', requireAuth, (req: AuthedRequest, res) => {
    const vault = req.authVault || readVaultCookie(req);
    const targetUserId = String(req.body?.userId || '').trim();
    if (!targetUserId || !vault.tokens[targetUserId] || !store.db.users[targetUserId]) {
      res.status(403).json({ error: 'Essa conta não está conectada neste dispositivo.' });
      return;
    }
    const targetUser = store.db.users[targetUserId];
    const nextSlots = upsertAccountSlot(vault.order, targetUserId, MAX_SAVED_ACCOUNTS);
    const nextVault: VaultCookie = {
      activeUserId: targetUserId,
      tokens: vault.tokens,
      order: nextSlots.ok ? nextSlots.slots : vault.order,
    };
    writeVaultCookie(req, res, nextVault);
    res.json(buildSessionPayload(targetUser, nextVault, vault.tokens[targetUserId]));
  });

  app.post('/api/auth/logout', (req, res) => {
    const vault = readVaultCookie(req);
    const targetUserId = String(req.body?.userId || vault.activeUserId || '');
    const nextTokens = { ...vault.tokens };
    if (targetUserId) delete nextTokens[targetUserId];
    const nextOrder = vault.order.filter((id) => id !== targetUserId && Boolean(nextTokens[id]));
    const nextActive = nextOrder[0] || null;
    const nextVault: VaultCookie = {
      activeUserId: nextActive,
      tokens: nextTokens,
      order: nextOrder,
    };
    writeVaultCookie(req, res, nextVault);
    if (nextActive && store.db.users[nextActive]) {
      res.json({ authenticated: true, ...buildSessionPayload(store.db.users[nextActive], nextVault) });
      return;
    }
    res.json({ authenticated: false, savedAccounts: [] });
  });

  app.post('/api/auth/logout-all', (req, res) => {
    const emptyVault: VaultCookie = { activeUserId: null, tokens: {}, order: [] };
    writeVaultCookie(req, res, emptyVault);
    res.json({ authenticated: false, savedAccounts: [] });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
    const vault = req.authVault || readVaultCookie(req);
    const targetUserId = String(req.body?.targetUserId || req.authUser!.id);
    if (targetUserId !== req.authUser!.id && !vault.tokens[targetUserId]) {
      res.status(403).json({ error: 'Sem autorização para alterar a senha desta conta.' });
      return;
    }
    const user = store.db.users[targetUserId];
    if (!user) {
      res.status(404).json({ error: 'Conta não encontrada.' });
      return;
    }

    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (!store.verifyPassword(currentPassword, user.passwordHash)) {
      res.status(401).json({ error: 'Senha atual incorreta.' });
      return;
    }
    const pwCheck = validatePassword(newPassword);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }
    if (store.isPasswordTaken(newPassword)) {
      res.status(409).json({
        error: 'A nova senha precisa ser única e diferente das senhas já utilizadas.',
      });
      return;
    }

    user.passwordHash = store.hashPassword(newPassword);
    store.save();
    res.json({ ok: true, message: 'Senha atualizada com sucesso.' });
  });

  app.delete('/api/auth/account', requireAuth, (req: AuthedRequest, res) => {
    const vault = req.authVault || readVaultCookie(req);
    const targetUserId = String(req.body?.targetUserId || req.authUser!.id);
    if (targetUserId !== req.authUser!.id && !vault.tokens[targetUserId]) {
      res.status(403).json({ error: 'Sem autorização para excluir esta conta.' });
      return;
    }
    const user = store.db.users[targetUserId];
    if (!user) {
      res.status(404).json({ error: 'Conta não encontrada.' });
      return;
    }
    const password = String(req.body?.password || '');
    if (!store.verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Confirme a senha correta da conta para excluí-la.' });
      return;
    }

    store.deleteUserAccount(targetUserId);

    const nextTokens = { ...vault.tokens };
    delete nextTokens[targetUserId];
    const nextOrder = vault.order.filter((id) => id !== targetUserId && Boolean(nextTokens[id]));
    const nextActive = nextOrder[0] || null;
    const nextVault: VaultCookie = {
      activeUserId: nextActive,
      tokens: nextTokens,
      order: nextOrder,
    };
    writeVaultCookie(req, res, nextVault);

    if (nextActive && store.db.users[nextActive]) {
      res.json({
        deleted: true,
        authenticated: true,
        ...buildSessionPayload(store.db.users[nextActive], nextVault),
      });
      return;
    }
    res.json({ deleted: true, authenticated: false, savedAccounts: [] });
  });

  // =========================================================================
  // PROFILE & SOCIAL FEED (TEXTS, POLLS, FILES, COMMENTS, LIKES)
  // =========================================================================
  app.put('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    const vault = req.authVault || readVaultCookie(req);
    const targetUserId = String(req.body?.targetUserId || req.authUser!.id);
    if (targetUserId !== req.authUser!.id && !vault.tokens[targetUserId]) {
      res.status(403).json({ error: 'Sem permissão para editar este perfil.' });
      return;
    }
    const updated = store.updateUserProfile(targetUserId, {
      displayName: req.body?.displayName,
      bio: req.body?.bio,
      avatar: typeof req.body?.avatar === 'string' ? sanitizeProfileVisual(req.body.avatar) : undefined,
      avatarShape:
        typeof req.body?.avatarShape === 'string'
          ? normalizeAvatarShape(req.body.avatarShape)
          : undefined,
      avatarAdjust: req.body?.avatarAdjust,
      cover: typeof req.body?.cover === 'string' ? sanitizeProfileVisual(req.body.cover) : undefined,
      coverAdjust: req.body?.coverAdjust,
      color: req.body?.color,
      themePreference: req.body?.themePreference,
    });
    if (!updated) {
      res.status(404).json({ error: 'Perfil não encontrado.' });
      return;
    }
    const publicProfile = store.toPublicProfile(updated);
    broadcastToAllUsers({
      type: 'profile:updated',
      profile: publicProfile,
    });
    res.json({ profile: publicProfile });
  });

  app.get('/api/profile/:identifier', (req, res) => {
    const { user: viewer } = resolveUserFromRequest(req);
    const target = store.findUserByIdentifier(req.params.identifier);
    if (!target) {
      res.status(404).json({ error: 'Perfil não encontrado.' });
      return;
    }
    const posts = store.db.posts
      .filter((p) => p.authorId === target.id)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((p) => hydratePost(p, viewer?.id));

    const isFriend = viewer ? viewer.friends.some((f) => f.userId === target.id) : false;
    res.json({
      profile: store.toPublicProfile(target),
      posts,
      isFriend,
      friendsCount: target.friends.length,
    });
  });

  app.get('/api/feed', (req, res) => {
    const { user: viewer } = resolveUserFromRequest(req);
    const authorFilter = String(req.query.authorId || '').trim();
    const posts = store.db.posts
      .filter((p) => (!authorFilter ? true : p.authorId === authorFilter))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((p) => hydratePost(p, viewer?.id));
    res.json({ posts });
  });

  app.post('/api/posts', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const type: 'text' | 'poll' | 'file' =
      req.body?.type === 'poll' ? 'poll' : req.body?.type === 'file' ? 'file' : 'text';
    const text = String(req.body?.text || '').trim().slice(0, 4000);
    const title = String(req.body?.title || '').trim().slice(0, 120);

    let pollOptions: PollOption[] | undefined;
    let pollQuestion: string | undefined;
    if (type === 'poll') {
      pollQuestion = String(req.body?.pollQuestion || title || text || 'Enquete').trim().slice(0, 240);
      const rawOpts = Array.isArray(req.body?.pollOptions) ? req.body.pollOptions : [];
      const opts = rawOpts
        .map((label: unknown, i: number) => ({
          id: 'opt_' + (i + 1) + '_' + crypto.randomBytes(3).toString('hex'),
          label: String(label || '').trim().slice(0, 120),
          votes: [],
        }))
        .filter((o: PollOption) => o.label.length > 0)
        .slice(0, 6);
      if (opts.length < 2) {
        res.status(400).json({ error: 'Adicione pelo menos 2 opções na enquete.' });
        return;
      }
      pollOptions = opts;
    }

    let attachment;
    if (req.body?.attachment && req.body.attachment.dataUrl) {
      const dataUrl = String(req.body.attachment.dataUrl || '');
      if (dataUrl.startsWith('data:')) {
        attachment = {
          name: String(req.body.attachment.name || 'arquivo').slice(0, 140),
          mimeType: String(req.body.attachment.mimeType || 'application/octet-stream').slice(0, 100),
          size: Number(req.body.attachment.size) || 0,
          dataUrl,
        };
      }
    }

    if (!text && !pollQuestion && !attachment) {
      res.status(400).json({ error: 'Escreva um texto, crie uma enquete ou anexe um arquivo.' });
      return;
    }

    const post: ProfilePost = {
      id: 'post_' + crypto.randomBytes(6).toString('hex'),
      authorId: user.id,
      type,
      title: title || undefined,
      text,
      pollQuestion,
      pollOptions,
      attachment,
      likes: [],
      comments: [],
      createdAt: Date.now(),
    };
    store.db.posts.unshift(post);
    store.save();
    const hydrated = hydratePost(post, user.id);
    broadcastToAllUsers({ type: 'feed:post_created', post: hydratePost(post) });
    res.status(201).json({ post: hydrated });
  });

  app.delete('/api/posts/:postId', requireAuth, (req: AuthedRequest, res) => {
    const post = store.db.posts.find((p) => p.id === req.params.postId);
    if (!post) {
      res.status(404).json({ error: 'Publicação não encontrada.' });
      return;
    }
    if (post.authorId !== req.authUser!.id) {
      res.status(403).json({ error: 'Apenas o dono do perfil pode apagar esta publicação.' });
      return;
    }
    store.db.posts = store.db.posts.filter((p) => p.id !== post.id);
    store.save();
    broadcastToAllUsers({ type: 'feed:post_deleted', postId: post.id, authorId: post.authorId });
    res.json({ deleted: true });
  });

  app.post('/api/posts/:postId/like', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const post = store.db.posts.find((p) => p.id === req.params.postId);
    if (!post) {
      res.status(404).json({ error: 'Publicação não encontrada.' });
      return;
    }
    const exists = post.likes.includes(user.id);
    post.likes = exists ? post.likes.filter((id) => id !== user.id) : [...post.likes, user.id];
    store.save();
    if (!exists && post.authorId !== user.id) {
      notifyAndPush(post.authorId, {
        type: 'post_like',
        title: `${user.displayName} curtiu sua publicação`,
        body: post.title || post.text.slice(0, 70) || 'Nova curtida no seu perfil',
        fromUserId: user.id,
        postId: post.id,
      });
    }
    const hydrated = hydratePost(post, user.id);
    broadcastToAllUsers({ type: 'feed:post_updated', post: hydratePost(post) });
    res.json({ post: hydrated });
  });

  app.post('/api/posts/:postId/comment', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const post = store.db.posts.find((p) => p.id === req.params.postId);
    if (!post) {
      res.status(404).json({ error: 'Publicação não encontrada.' });
      return;
    }
    const text = String(req.body?.text || '').trim().slice(0, 600);
    if (!text) {
      res.status(400).json({ error: 'Escreva um comentário.' });
      return;
    }
    post.comments.push({
      id: 'cmt_' + crypto.randomBytes(5).toString('hex'),
      authorId: user.id,
      authorHandle: user.handle,
      authorName: user.displayName,
      authorAvatar: user.avatar,
      authorAvatarShape: normalizeAvatarShape(user.avatarShape),
      authorColor: user.color,
      text,
      createdAt: Date.now(),
    });
    store.save();
    if (post.authorId !== user.id) {
      notifyAndPush(post.authorId, {
        type: 'post_comment',
        title: `${user.displayName} comentou no seu perfil`,
        body: text.slice(0, 80),
        fromUserId: user.id,
        postId: post.id,
      });
    }
    const hydrated = hydratePost(post, user.id);
    broadcastToAllUsers({ type: 'feed:post_updated', post: hydratePost(post) });
    res.json({ post: hydrated });
  });

  app.post('/api/posts/:postId/vote', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const post = store.db.posts.find((p) => p.id === req.params.postId);
    if (!post || post.type !== 'poll' || !post.pollOptions) {
      res.status(404).json({ error: 'Enquete não encontrada.' });
      return;
    }
    const optionId = String(req.body?.optionId || '');
    post.pollOptions = voteOnPoll(post.pollOptions, optionId, user.id);
    store.save();
    const hydrated = hydratePost(post, user.id);
    broadcastToAllUsers({ type: 'feed:post_updated', post: hydratePost(post) });
    res.json({ post: hydrated });
  });

  // =========================================================================
  // FRIENDS, SEARCH BY UNIQUE ID / @, & PUSH NOTIFICATIONS
  // =========================================================================
  app.get('/api/users/search', requireAuth, (req: AuthedRequest, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const users = Object.values(store.db.users)
      .filter((u) => {
        if (!q) return true;
        return (
          u.id.toLowerCase().includes(q) ||
          u.handle.toLowerCase().includes(q) ||
          u.displayName.toLowerCase().includes(q)
        );
      })
      .slice(0, 30)
      .map((u) => store.toPublicProfile(u));
    res.json({ users });
  });

  app.post('/api/friends/request', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const target = store.findUserByIdentifier(String(req.body?.targetIdentifier || ''));
    if (!target) {
      res.status(404).json({ error: 'Nenhum usuário encontrado com esse ID ou @.' });
      return;
    }
    if (target.id === me.id) {
      res.status(400).json({ error: 'Você não pode adicionar a si mesmo.' });
      return;
    }
    if (me.friends.some((f) => f.userId === target.id)) {
      res.status(409).json({ error: `${target.displayName} já está na sua lista de amigos.` });
      return;
    }

    // Auto-accept if target already requested us
    const reverseReq = store.db.friendRequests.find(
      (r) => r.fromUserId === target.id && r.toUserId === me.id
    );
    if (reverseReq) {
      store.db.friendRequests = store.db.friendRequests.filter((r) => r.id !== reverseReq.id);
      me.friends.push({ userId: target.id, favorite: false, addedAt: Date.now() });
      target.friends.push({ userId: me.id, favorite: false, addedAt: Date.now() });
      store.save();
      notifyAndPush(target.id, {
        type: 'friend_accepted',
        title: `${me.displayName} aceitou sua amizade`,
        body: `Agora vocês podem colaborar em tempo real (${me.handle}).`,
        fromUserId: me.id,
      });
      res.json({ status: 'accepted', target: store.toPublicProfile(target) });
      return;
    }

    const duplicate = store.db.friendRequests.find(
      (r) => r.fromUserId === me.id && r.toUserId === target.id
    );
    if (duplicate) {
      res.status(409).json({ error: 'Convite de amizade já enviado.' });
      return;
    }

    const reqItem = {
      id: 'fr_' + crypto.randomBytes(6).toString('hex'),
      fromUserId: me.id,
      toUserId: target.id,
      createdAt: Date.now(),
    };
    store.db.friendRequests.push(reqItem);
    store.save();
    notifyAndPush(target.id, {
      type: 'friend_request',
      title: `Convite de amizade de ${me.displayName}`,
      body: `${me.handle} (${me.id}) quer se conectar com você.`,
      fromUserId: me.id,
    });
    res.status(201).json({ status: 'sent', request: reqItem, target: store.toPublicProfile(target) });
  });

  app.post('/api/friends/respond', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const requestId = String(req.body?.requestId || '');
    const accept = Boolean(req.body?.accept);
    const reqItem = store.db.friendRequests.find((r) => r.id === requestId && r.toUserId === me.id);
    if (!reqItem) {
      res.status(404).json({ error: 'Solicitação não encontrada.' });
      return;
    }
    store.db.friendRequests = store.db.friendRequests.filter((r) => r.id !== reqItem.id);
    const sender = store.db.users[reqItem.fromUserId];
    if (accept && sender) {
      if (!me.friends.some((f) => f.userId === sender.id)) {
        me.friends.push({ userId: sender.id, favorite: false, addedAt: Date.now() });
      }
      if (!sender.friends.some((f) => f.userId === me.id)) {
        sender.friends.push({ userId: me.id, favorite: false, addedAt: Date.now() });
      }
      notifyAndPush(sender.id, {
        type: 'friend_accepted',
        title: `${me.displayName} aceitou seu convite`,
        body: `Vocês agora são amigos no WorxStudios (${me.handle}).`,
        fromUserId: me.id,
      });
    }
    store.save();
    res.json({ ok: true, accepted: accept });
  });

  app.post('/api/friends/favorite', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const friendId = String(req.body?.friendId || '');
    const entry = me.friends.find((f) => f.userId === friendId);
    if (!entry) {
      res.status(404).json({ error: 'Amigo não encontrado na sua lista.' });
      return;
    }
    entry.favorite = !entry.favorite;
    store.save();
    res.json({ ok: true, favorite: entry.favorite });
  });

  app.delete('/api/friends/:friendId', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const friendId = req.params.friendId;
    me.friends = me.friends.filter((f) => f.userId !== friendId);
    const other = store.db.users[friendId];
    if (other) {
      other.friends = other.friends.filter((f) => f.userId !== me.id);
    }
    store.save();
    res.json({ ok: true });
  });

  app.post('/api/notifications/read', requireAuth, (req: AuthedRequest, res) => {
    const me = req.authUser!;
    const notifId = req.body?.notificationId ? String(req.body.notificationId) : null;
    for (const n of me.notifications) {
      if (!notifId || n.id === notifId) {
        n.read = true;
      }
    }
    store.save();
    res.json({ notifications: me.notifications });
  });

  // =========================================================================
  // WORKSPACE SYNC & OFFLINE RECONCILIATION (UNLIMITED MEMORY / CLOUD ACCOUNT)
  // =========================================================================
  app.get('/api/workspace', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    res.json({
      workspaceData: user.workspaceData,
      workspaceUpdatedAt: user.workspaceUpdatedAt,
      editHistory: user.editHistory,
    });
  });

  app.put('/api/workspace', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const incoming = req.body?.workspaceData;
    const clientUpdatedAt = Number(req.body?.updatedAt) || Date.now();
    const isOfflineFlush = Boolean(req.body?.isOfflineFlush);

    if (!incoming || typeof incoming !== 'object') {
      res.status(400).json({ error: 'Dados de workspace inválidos.' });
      return;
    }

    if (isOfflineFlush && user.workspaceData) {
      user.workspaceData = mergeOfflineWorkspaceSync(
        user.workspaceData as Record<string, any>,
        incoming,
        clientUpdatedAt,
        user.workspaceUpdatedAt
      ) as Record<string, unknown>;
    } else {
      user.workspaceData = incoming;
    }
    user.workspaceUpdatedAt = Math.max(user.workspaceUpdatedAt, clientUpdatedAt);

    if (req.body?.historyEntry) {
      const h = req.body.historyEntry;
      user.editHistory = appendEditHistory(user.editHistory, {
        id: 'hist_' + crypto.randomBytes(6).toString('hex'),
        pageId: String(h.pageId || ''),
        pageTitle: String(h.pageTitle || 'Workspace'),
        blockId: h.blockId ? String(h.blockId) : undefined,
        action: h.action || (isOfflineFlush ? 'sync_offline' : 'edit_block'),
        summary: String(h.summary || (isOfflineFlush ? 'Sincronizou alterações offline' : 'Editou página')),
        userId: user.id,
        handle: user.handle,
        displayName: user.displayName,
        color: user.color,
        timestamp: Date.now(),
      });
    }

    store.save();
    res.json({
      ok: true,
      workspaceUpdatedAt: user.workspaceUpdatedAt,
      workspaceData: isOfflineFlush ? user.workspaceData : undefined,
      editHistory: user.editHistory,
    });
  });

  // =========================================================================
  // HOST-AS-SERVER COLLABORATION & PERMISSIONS
  // =========================================================================
  app.get('/api/collab/rooms', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const rooms = Object.values(store.db.rooms)
      .filter((r) => r.hostUserId === user.id || Boolean(r.guests[user.id]))
      .map((r) => summarizeRoom(r, user.id));
    res.json({ rooms });
  });

  app.post('/api/collab/host/start', requireAuth, (req: AuthedRequest, res) => {
    const host = req.authUser!;
    const pageId = String(req.body?.pageId || 'page_shared');
    const pageTitle = String(req.body?.pageTitle || 'Projeto Compartilhado');
    const projectData = (req.body?.projectData && typeof req.body.projectData === 'object'
      ? req.body.projectData
      : {}) as Record<string, unknown>;

    let room = Object.values(store.db.rooms).find(
      (r) => r.hostUserId === host.id && r.pageId === pageId
    );
      if (!room) {
      const roomId = 'ROOM-' + crypto.randomBytes(4).toString('hex').toUpperCase();
      room = {
        roomId,
        hostUserId: host.id,
        pageId,
        pageTitle,
        isHosting: true,
        projectData,
        guests: {},
        chatMessages: [],
        editHistory: [
          {
            id: 'hist_' + crypto.randomBytes(6).toString('hex'),
            pageId,
            pageTitle,
            action: 'permission_change',
            summary: 'Iniciou servidor de colaboração ao vivo',
            userId: host.id,
            handle: host.handle,
            displayName: host.displayName,
            color: host.color,
            timestamp: Date.now(),
          },
        ],
        snapshots: [],
        rev: 1,
        updatedAt: Date.now(),
      };
      store.db.rooms[roomId] = room;
    } else {
      room.isHosting = true;
      room.pageTitle = pageTitle;
      room.projectData = projectData;
      room.rev = (room.rev || 1) + 1;
      room.updatedAt = Date.now();
    }
    store.save();
    broadcastRoomPresence(room.roomId);
    broadcastToRoom(room.roomId, {
      type: 'doc:sync',
      roomId: room.roomId,
      rev: room.rev,
      projectData: room.projectData,
      editHistory: room.editHistory,
      updatedAt: room.updatedAt,
    });
    res.json({ room: summarizeRoom(room, host.id) });
  });

  app.post('/api/collab/host/stop', requireAuth, (req: AuthedRequest, res) => {
    const host = req.authUser!;
    const room = store.db.rooms[String(req.body?.roomId || '')];
    if (!room || room.hostUserId !== host.id) {
      res.status(404).json({ error: 'Sala de anfitrião não encontrada.' });
      return;
    }
    room.isHosting = false;
    room.updatedAt = Date.now();
    store.save();
    broadcastToRoom(room.roomId, {
      type: 'room:host_stopped',
      roomId: room.roomId,
      message: `${host.displayName} encerrou o servidor compartilhado deste projeto.`,
    });
    res.json({ ok: true, room: summarizeRoom(room, host.id) });
  });

  app.post('/api/collab/invite', requireAuth, (req: AuthedRequest, res) => {
    const host = req.authUser!;
    const room = store.db.rooms[String(req.body?.roomId || '')];
    if (!room || room.hostUserId !== host.id) {
      res.status(403).json({ error: 'Apenas o anfitrião pode convidar colaboradores.' });
      return;
    }
    const target = store.findUserByIdentifier(String(req.body?.targetIdentifier || ''));
    if (!target) {
      res.status(404).json({ error: 'Usuário não encontrado pelo ID ou @.' });
      return;
    }
    if (target.id === host.id) {
      res.status(400).json({ error: 'Você já é o anfitrião deste projeto.' });
      return;
    }

    const role: 'editor' | 'viewer' = req.body?.role === 'editor' ? 'editor' : 'viewer';
    room.guests[target.id] = {
      userId: target.id,
      handle: target.handle,
      displayName: target.displayName,
      color: target.color,
      avatar: target.avatar,
      role,
      canChat: req.body?.canChat !== false,
      canComment: req.body?.canComment !== false,
      joinedAt: Date.now(),
      online: Boolean(userSockets.get(target.id)?.size),
    };
    room.editHistory = appendEditHistory(room.editHistory, {
      id: 'hist_' + crypto.randomBytes(6).toString('hex'),
      pageId: room.pageId,
      pageTitle: room.pageTitle,
      action: 'permission_change',
      summary: `Convidou ${target.displayName} (${role === 'editor' ? 'Editar' : 'Visualizar'})`,
      userId: host.id,
      handle: host.handle,
      displayName: host.displayName,
      color: host.color,
      timestamp: Date.now(),
    });
    store.save();

    notifyAndPush(target.id, {
      type: 'project_invite',
      title: `Convite de ${host.displayName} para colaborar`,
      body: `Projeto "${room.pageTitle}" · Permissão: ${role === 'editor' ? 'Editar' : 'Visualizar'}`,
      fromUserId: host.id,
      roomId: room.roomId,
    });
    pushToUser(target.id, {
      type: 'collab:invited',
      room: summarizeRoom(room, target.id),
    });
    broadcastRoomPresence(room.roomId);

    res.json({ room: summarizeRoom(room, host.id) });
  });

  app.post('/api/collab/permission', requireAuth, (req: AuthedRequest, res) => {
    const host = req.authUser!;
    const room = store.db.rooms[String(req.body?.roomId || '')];
    if (!room || !canManagePermissions(getRoomRole(room, host.id))) {
      res.status(403).json({ error: 'Apenas o anfitrião pode gerenciar permissões.' });
      return;
    }

    const targetUserId = String(req.body?.targetUserId || '');
    const guest = room.guests[targetUserId];
    if (!guest) {
      res.status(404).json({ error: 'Convidado não encontrado.' });
      return;
    }

    if (req.body?.role === 'remove') {
      delete room.guests[targetUserId];
      room.editHistory = appendEditHistory(room.editHistory, {
        id: 'hist_' + crypto.randomBytes(6).toString('hex'),
        pageId: room.pageId,
        pageTitle: room.pageTitle,
        action: 'permission_change',
        summary: `Removeu acesso de ${guest.displayName}`,
        userId: host.id,
        handle: host.handle,
        displayName: host.displayName,
        color: host.color,
        timestamp: Date.now(),
      });
      store.save();
      pushToUser(targetUserId, { type: 'room:kicked', roomId: room.roomId });
      broadcastRoomPresence(room.roomId);
      res.json({ room: summarizeRoom(room, host.id) });
      return;
    }

    if (req.body?.role === 'editor' || req.body?.role === 'viewer') {
      guest.role = req.body.role;
    }
    if (typeof req.body?.canChat === 'boolean') guest.canChat = req.body.canChat;
    if (typeof req.body?.canComment === 'boolean') guest.canComment = req.body.canComment;

    room.editHistory = appendEditHistory(room.editHistory, {
      id: 'hist_' + crypto.randomBytes(6).toString('hex'),
      pageId: room.pageId,
      pageTitle: room.pageTitle,
      action: 'permission_change',
      summary: `Alterou permissão de ${guest.displayName} para ${guest.role === 'editor' ? 'Editar' : 'Visualizar'}`,
      userId: host.id,
      handle: host.handle,
      displayName: host.displayName,
      color: host.color,
      timestamp: Date.now(),
    });
    store.save();

    pushToUser(targetUserId, {
      type: 'room:permission_updated',
      roomId: room.roomId,
      role: guest.role,
      canChat: guest.canChat,
      canComment: guest.canComment,
    });
    broadcastRoomPresence(room.roomId);
    res.json({ room: summarizeRoom(room, host.id) });
  });

  app.get('/api/collab/room/:roomId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const room = store.db.rooms[req.params.roomId];
    if (!room) {
      res.status(404).json({ error: 'Sala não encontrada.' });
      return;
    }
    const role = getRoomRole(room, user.id);
    if (!role) {
      res.status(403).json({ error: 'Sem acesso a este projeto.' });
      return;
    }
    res.json({
      room: {
        ...summarizeRoom(room, user.id),
        projectData: room.projectData,
        chatMessages: room.chatMessages,
        editHistory: room.editHistory,
        snapshots: room.snapshots,
        onlineUsers: getRoomOnlineUsers(room.roomId),
      },
    });
  });

  // =========================================================================
  // VITE MIDDLEWARE (DEV) OR STATIC DIST SERVING (PROD)
  // =========================================================================
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[WorxStudios] Full-stack server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[WorxStudios] Server startup failure:', err);
  process.exit(1);
});
