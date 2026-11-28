import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  Users,
  Radio,
  History,
  Settings,
  User as UserIcon,
  WifiOff,
  RefreshCw,
} from 'lucide-react';
import {
  apiFetch,
  clearOfflinePendingSync,
  getInMemoryToken,
  getOfflinePendingSync,
  saveOfflinePendingSync,
  setInMemoryToken,
} from './lib/api';
import { canEditDocument, canSendChat, shouldAcceptRoomRevision } from './lib/domain';
import type { EditHistoryEntry, PublicUserProfile } from './lib/domain';
import type {
  FriendProfile,
  FriendRequestView,
  NotificationItem,
  RemoteCursor,
  RoomFullState,
  RoomSummary,
  SessionPayload,
  SessionUser,
  WorkspacePageSummary,
} from './lib/types';
import { AuthScreen } from './components/AuthScreen';
import { ProfileModal } from './components/ProfileModal';
import { SettingsAndFriendsModal } from './components/SettingsAndFriendsModal';
import {
  CollabSessionModal,
  CompactChatWidget,
  LiveCursorsLayer,
  NotificationsModal,
} from './components/CollaborationSuite';
import { UserAvatar } from './components/UserAvatar';

declare global {
  interface Window {
    WorxCloudBridge?: {
      boot: (accountId: string, serverWorkspaceData?: Record<string, unknown> | null) => Promise<void>;
      resetToLoggedOut: () => void;
      hydrateWorkspace: (workspaceData: Record<string, unknown>) => void;
      getWorkspaceSnapshot: () => Record<string, unknown> | null;
      getCurrentPage: () => Record<string, any> | null;
      getPageById: (pageId: string) => Record<string, any> | null;
      getWorkspacePagesSummary: () => WorkspacePageSummary[];
      openSharedPage: (pageData: Record<string, unknown>, isReadOnly: boolean) => void;
      applyRemotePageData: (pageData: Record<string, unknown>, isReadOnly: boolean) => void;
      setReadOnly: (locked: boolean) => void;
      setTheme: (themeId: string) => void;
      showToast: (msg: string) => void;
      selectPage: (pageId: string) => void;
      openHome: () => void;
      getAccountKey: () => string;
    };
    __worxOnStateSaved?: (state: Record<string, unknown>) => void;
    __worxOnLiveDelta?: (pageData: Record<string, unknown>) => void;
    __worxOpenCloudSettings?: boolean;
    __worxInjectSettingsSection?: () => void;
    __worxOpenNotifications?: () => void;
  }
}

export default function App() {
  const [booted, setBooted] = useState(false);
  const [offlineGuestMode, setOfflineGuestMode] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');

  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null);
  const [savedAccounts, setSavedAccounts] = useState<PublicUserProfile[]>([]);
  const [friends, setFriends] = useState<FriendProfile[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<FriendRequestView[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<FriendRequestView[]>([]);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);

  // Active modals
  const [profileTarget, setProfileTarget] = useState<string | null>(null);
  const [settingsTab, setSettingsTab] = useState<'accounts' | 'friends' | 'sync' | 'studio' | null>(null);
  const [collabModalTab, setCollabModalTab] = useState<'collab' | 'history' | null>(null);
  const [preselectedInviteId, setPreselectedInviteId] = useState('');
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  // Live Collaboration & Cursors & Chat & Social Live Events
  const [activeRoom, setActiveRoom] = useState<RoomFullState | null>(null);
  const [cursors, setCursors] = useState<Record<string, RemoteCursor>>({});
  const [chatOpen, setChatOpen] = useState(false);
  const [chatUnread, setChatUnread] = useState(0);
  const [liveEvent, setLiveEvent] = useState<{ seq: number; msg: any } | null>(null);

  // Online / Offline state
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [hasPendingSync, setHasPendingSync] = useState(false);

  // Portal Targets inside WorxStudios Shell
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  const [sidebarSlot, setSidebarSlot] = useState<HTMLElement | null>(null);
  const [liveBarSlot, setLiveBarSlot] = useState<HTMLElement | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const activeRoomRef = useRef<RoomFullState | null>(null);
  const currentUserRef = useRef<SessionUser | null>(null);
  const roomsRef = useRef<RoomSummary[]>([]);
  const chatOpenRef = useRef(chatOpen);
  const lastCursorSentRef = useRef(0);

  activeRoomRef.current = activeRoom;
  currentUserRef.current = currentUser;
  roomsRef.current = rooms;
  chatOpenRef.current = chatOpen;

  const showToast = useCallback((msg: string) => {
    if (window.WorxCloudBridge?.showToast) {
      window.WorxCloudBridge.showToast(msg);
    }
  }, []);

  const triggerBrowserPush = useCallback((title: string, body: string) => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        if (navigator.serviceWorker?.controller) {
          navigator.serviceWorker.ready
            .then((reg) => reg.showNotification(title, { body, icon: '/icon-192.png' }))
            .catch(() => new Notification(title, { body, icon: '/icon-192.png' }));
        } else {
          new Notification(title, { body, icon: '/icon-192.png' });
        }
      } catch {
        // Ignore browser notification restrictions
      }
    }
  }, []);

  // Ensure portal mount slots inside WorxStudios shell
  useEffect(() => {
    const headerRight = document.querySelector('#top-header > div:last-child');
    if (headerRight) {
      let slot = document.getElementById('wx-cloud-topbar-slot');
      if (!slot) {
        slot = document.createElement('div');
        slot.id = 'wx-cloud-topbar-slot';
        slot.className = 'flex items-center gap-1 shrink-0 mr-1';
        headerRight.insertBefore(slot, headerRight.firstChild);
      }
      setTopbarSlot(slot);
    }

    const sidebar = document.getElementById('sidebar');
    if (sidebar) {
      let slot = document.getElementById('wx-cloud-sidebar-slot');
      if (!slot) {
        slot = document.createElement('div');
        slot.id = 'wx-cloud-sidebar-slot';
        slot.className = 'px-2.5 py-2 border-t n-border';
        const footer = sidebar.lastElementChild;
        if (footer) sidebar.insertBefore(slot, footer);
        else sidebar.appendChild(slot);
      }
      setSidebarSlot(slot);
    }

    const pageWrapper = document.getElementById('page-content-wrapper');
    if (pageWrapper) {
      let slot = document.getElementById('wx-live-session-slot');
      if (!slot) {
        slot = document.createElement('div');
        slot.id = 'wx-live-session-slot';
        pageWrapper.insertBefore(slot, pageWrapper.firstChild);
      }
      setLiveBarSlot(slot);
    }

    // Register service worker for PWA & offline resilience
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);

  const applySessionPayload = useCallback(
    async (payload: SessionPayload) => {
      if (payload.wsToken) {
        setInMemoryToken(payload.wsToken);
      }
      setSavedAccounts(payload.savedAccounts || []);
      if (!payload.user) {
        setInMemoryToken(null);
        setCurrentUser(null);
        setFriends([]);
        setIncomingRequests([]);
        setOutgoingRequests([]);
        setRooms([]);
        setActiveRoom(null);
        setCursors({});
        setChatOpen(false);
        setChatUnread(0);
        setProfileTarget(null);
        setSettingsTab(null);
        setCollabModalTab(null);
        setNotificationsOpen(false);
        setShowAuthModal(false);
        setOfflineGuestMode(false);
        window.WorxCloudBridge?.resetToLoggedOut?.();
        return;
      }

      const u = payload.user;
      setCurrentUser(u);
      setFriends(payload.friends || []);
      setIncomingRequests(payload.incomingRequests || []);
      setOutgoingRequests(payload.outgoingRequests || []);
      setRooms(payload.rooms || []);
      setShowAuthModal(false);
      setOfflineGuestMode(false);
      setActiveRoom(null);
      setCursors({});

      let initialData = payload.workspaceData || null;
      const pending = await getOfflinePendingSync(u.id);
      if (pending) {
        setHasPendingSync(true);
        if (navigator.onLine) {
          try {
            const syncRes = await apiFetch<{
              workspaceData?: Record<string, unknown>;
              workspaceUpdatedAt: number;
              editHistory: EditHistoryEntry[];
            }>('/api/workspace', {
              method: 'PUT',
              body: JSON.stringify({
                workspaceData: pending.workspaceData,
                updatedAt: pending.updatedAt,
                isOfflineFlush: true,
              }),
            });
            await clearOfflinePendingSync(u.id);
            setHasPendingSync(false);
            if (syncRes.workspaceData) initialData = syncRes.workspaceData;
            showToast('Alterações offline sincronizadas com sua conta ✓');
          } catch {
            // Keep pending in queue
          }
        }
      } else {
        setHasPendingSync(false);
      }

      await window.WorxCloudBridge?.boot(u.id, initialData);
      if (u.themePreference && (!initialData || !initialData.theme)) {
        window.WorxCloudBridge?.setTheme(u.themePreference);
      }
    },
    [showToast]
  );

  const refreshSession = useCallback(async () => {
    try {
      const res = await apiFetch<SessionPayload>('/api/auth/me');
      setSavedAccounts(res.savedAccounts || []);
      if (res.authenticated && res.user) {
        if (res.wsToken) setInMemoryToken(res.wsToken);
        setCurrentUser(res.user);
        setFriends(res.friends || []);
        setIncomingRequests(res.incomingRequests || []);
        setOutgoingRequests(res.outgoingRequests || []);
        setRooms(res.rooms || []);
      }
    } catch {
      // Offline or unauthenticated
    }
  }, []);

  // Initial startup auth check
  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch<SessionPayload>('/api/auth/me');
        if (res.authenticated && res.user) {
          await applySessionPayload(res);
        } else {
          setSavedAccounts(res.savedAccounts || []);
          await window.WorxCloudBridge?.boot('offline_guest', null);
        }
      } catch {
        await window.WorxCloudBridge?.boot('offline_guest', null);
      } finally {
        setBooted(true);
      }
    })();
  }, [applySessionPayload]);

  // Connect WebSocket whenever user & wsToken are active and online
  useEffect(() => {
    const token = getInMemoryToken();
    if (!currentUser || !token || !isOnline) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      return;
    }

    let closedByEffect = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    function connect() {
      if (closedByEffect) return;
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(token!)}`);
      wsRef.current = ws;

      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 20000);

      ws.onopen = () => {
        if (activeRoomRef.current) {
          ws.send(JSON.stringify({ type: 'room:join', roomId: activeRoomRef.current.roomId }));
          return;
        }
        const uid = currentUserRef.current?.id;
        const hosted = uid
          ? roomsRef.current.find((r) => r.hostUserId === uid && r.isHosting)
          : null;
        if (hosted) {
          ws.send(JSON.stringify({ type: 'room:join', roomId: hosted.roomId }));
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'pong') return;

          if (
            msg.type === 'profile:updated' ||
            msg.type === 'feed:post_created' ||
            msg.type === 'feed:post_updated' ||
            msg.type === 'feed:post_deleted'
          ) {
            setLiveEvent((prev) => ({ seq: (prev?.seq || 0) + 1, msg }));
            if (msg.type === 'profile:updated' && msg.profile) {
              const updated = msg.profile as PublicUserProfile;
              setCurrentUser((prev) =>
                prev && prev.id === updated.id ? { ...prev, ...updated } : prev
              );
              setSavedAccounts((prev) =>
                prev.map((a) => (a.id === updated.id ? { ...a, ...updated } : a))
              );
              setFriends((prev) =>
                prev.map((f) => (f.id === updated.id ? { ...f, ...updated } : f))
              );
              setActiveRoom((prev) =>
                prev
                  ? {
                      ...prev,
                      hostProfile:
                        prev.hostProfile?.id === updated.id
                          ? { ...prev.hostProfile, ...updated }
                          : prev.hostProfile,
                      guests: prev.guests.map((g) =>
                        g.userId === updated.id
                          ? {
                              ...g,
                              displayName: updated.displayName,
                              color: updated.color,
                              avatar: updated.avatar,
                              avatarShape: updated.avatarShape,
                            }
                          : g
                      ),
                    }
                  : prev
              );
            }
            return;
          }

          if (msg.type === 'notify:push' && msg.notification) {
            const notif = msg.notification as NotificationItem;
            setCurrentUser((prev) =>
              prev
                ? { ...prev, notifications: [notif, ...(prev.notifications || [])].slice(0, 100) }
                : prev
            );
            showToast(`🔔 ${notif.title}`);
            triggerBrowserPush(notif.title, notif.body);
            refreshSession();
            return;
          }

          if (msg.type === 'collab:invited' && msg.room) {
            refreshSession();
            return;
          }

          if (msg.type === 'room:state' && msg.room) {
            const full = msg.room as RoomFullState;
            setActiveRoom(full);
            const readOnly = !canEditDocument(full.role);
            if (full.projectData && Object.keys(full.projectData).length > 0) {
              window.WorxCloudBridge?.openSharedPage(full.projectData, readOnly);
            }
            return;
          }

          if (msg.type === 'room:presence') {
            setActiveRoom((prev) => {
              if (!prev || prev.roomId !== msg.roomId) return prev;
              return {
                ...prev,
                isHosting: msg.isHosting,
                onlineUsers: msg.onlineUsers || prev.onlineUsers,
                guests: msg.guests || prev.guests,
              };
            });
            return;
          }

          if (msg.type === 'cursor:update') {
            if (msg.userId === currentUserRef.current?.id) return;
            setCursors((prev) => ({
              ...prev,
              [msg.userId]: {
                userId: msg.userId,
                displayName: msg.displayName,
                handle: msg.handle,
                color: msg.color,
                x: msg.x,
                y: msg.y,
                blockId: msg.blockId,
                pageId: msg.pageId,
                lastSeen: Date.now(),
              },
            }));
            return;
          }

          if (msg.type === 'doc:sync') {
            setActiveRoom((prev) => {
              if (!prev || prev.roomId !== msg.roomId) return prev;
              const incomingRev = Number(msg.rev) || 0;
              if (!shouldAcceptRoomRevision(prev.rev || 0, incomingRev)) {
                return prev;
              }
              const readOnly = !canEditDocument(prev.role);
              if (msg.projectData) {
                if (msg.projectData.id && prev.pageId !== msg.projectData.id) {
                  window.WorxCloudBridge?.openSharedPage(msg.projectData, readOnly);
                } else {
                  window.WorxCloudBridge?.applyRemotePageData(msg.projectData, readOnly);
                }
              }
              return {
                ...prev,
                pageId: msg.projectData?.id || prev.pageId,
                pageTitle: msg.projectData?.title || prev.pageTitle,
                projectData: msg.projectData || prev.projectData,
                editHistory: msg.editHistory || prev.editHistory,
                rev: incomingRev > 0 ? incomingRev : prev.rev,
                updatedAt: msg.updatedAt || Date.now(),
              };
            });
            return;
          }

          if (msg.type === 'history:update') {
            setActiveRoom((prev) =>
              prev && prev.roomId === msg.roomId
                ? { ...prev, editHistory: msg.editHistory || prev.editHistory }
                : prev
            );
            return;
          }

          if (msg.type === 'snapshots:update') {
            setActiveRoom((prev) =>
              prev && prev.roomId === msg.roomId
                ? { ...prev, snapshots: msg.snapshots || prev.snapshots }
                : prev
            );
            return;
          }

          if (msg.type === 'chat:message' && msg.message) {
            setActiveRoom((prev) => {
              if (!prev || prev.roomId !== msg.roomId) return prev;
              return {
                ...prev,
                chatMessages: [...prev.chatMessages, msg.message],
              };
            });
            if (!chatOpenRef.current && msg.message.userId !== currentUserRef.current?.id) {
              setChatUnread((c) => c + 1);
            }
            return;
          }

          if (msg.type === 'room:permission_updated') {
            setActiveRoom((prev) => {
              if (!prev || prev.roomId !== msg.roomId) return prev;
              const readOnly = !canEditDocument(msg.role);
              window.WorxCloudBridge?.setReadOnly(readOnly);
              return { ...prev, role: msg.role };
            });
            showToast(
              `Sua permissão foi atualizada para: ${
                msg.role === 'editor' ? 'Pode Editar' : 'Apenas Visualizar'
              }`
            );
            return;
          }

          if (msg.type === 'room:host_stopped') {
            showToast(msg.message || 'O anfitrião encerrou o servidor compartilhado.');
            setActiveRoom((prev) =>
              prev && prev.roomId === msg.roomId ? { ...prev, isHosting: false } : prev
            );
            return;
          }

          if (msg.type === 'room:kicked') {
            showToast('Seu acesso a este projeto compartilhado foi removido pelo anfitrião.');
            setActiveRoom(null);
            setCursors({});
            window.WorxCloudBridge?.setReadOnly(false);
            if (currentUserRef.current) {
              window.WorxCloudBridge?.boot(currentUserRef.current.id, null);
            }
            return;
          }

          if (msg.type === 'permission:denied' || msg.type === 'room:error') {
            showToast(msg.message || 'Ação não permitida.');
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        if (!closedByEffect && navigator.onLine) {
          reconnectTimer = setTimeout(connect, 1800);
        }
      };
    }

    connect();
    return () => {
      closedByEffect = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [currentUser?.id, isOnline, refreshSession, showToast, triggerBrowserPush]);

  // Sync Workspace Changes + Live Deltas + Offline Queue Flush
  const syncWorkspaceToServer = useCallback(
    async (stateData: Record<string, unknown>, isOfflineFlush = false) => {
      const user = currentUserRef.current;
      if (!user) return;
      if (!navigator.onLine) {
        await saveOfflinePendingSync({
          accountId: user.id,
          workspaceData: stateData,
          updatedAt: Date.now(),
        });
        setHasPendingSync(true);
        return;
      }
      try {
        const currentPage = window.WorxCloudBridge?.getCurrentPage?.();
        const res = await apiFetch<{
          workspaceUpdatedAt: number;
          editHistory: EditHistoryEntry[];
        }>('/api/workspace', {
          method: 'PUT',
          body: JSON.stringify({
            workspaceData: stateData,
            updatedAt: Date.now(),
            isOfflineFlush,
            historyEntry: currentPage
              ? {
                  pageId: currentPage.id,
                  pageTitle: currentPage.title || 'Sem título',
                  summary: isOfflineFlush ? 'Sincronizou alterações offline' : 'Atualizou workspace',
                }
              : undefined,
          }),
        });
        await clearOfflinePendingSync(user.id);
        setHasPendingSync(false);
        if (res.editHistory) {
          setCurrentUser((prev) => (prev ? { ...prev, editHistory: res.editHistory } : prev));
        }
      } catch {
        await saveOfflinePendingSync({
          accountId: user.id,
          workspaceData: stateData,
          updatedAt: Date.now(),
        });
        setHasPendingSync(true);
      }
    },
    []
  );

  useEffect(() => {
    window.__worxOnStateSaved = (stateData) => {
      const room = activeRoomRef.current;
      const user = currentUserRef.current;
      // Do not overwrite guest's personal workspace while inspecting a host's room
      if (room && user && room.hostUserId !== user.id) return;
      syncWorkspaceToServer(stateData, false);
    };

    window.__worxOnLiveDelta = (pageData) => {
      const room = activeRoomRef.current;
      const ws = wsRef.current;
      if (!room || !ws || ws.readyState !== WebSocket.OPEN) return;
      if (!canEditDocument(room.role)) return;
      if (pageData.id !== room.pageId) return;
      ws.send(
        JSON.stringify({
          type: 'doc:delta',
          roomId: room.roomId,
          projectData: pageData,
          action: 'edit_block',
          summary: `Editou "${String(pageData.title || 'Sem título')}"`,
        })
      );
    };

    window.__worxOpenCloudSettings = true;
    window.__worxInjectSettingsSection = () => {
      const box = document.getElementById('modal-box');
      if (!box || box.querySelector('#wx-cloud-settings-anchor')) return;
      const banner = document.createElement('div');
      banner.id = 'wx-cloud-settings-anchor';
      banner.className = 'mb-3 p-3 rounded-xl border n-accent-border n-bg-card flex flex-wrap items-center justify-between gap-2 text-xs';
      banner.innerHTML =
        '<div><b class="block">Contas (até 5), Perfil & Amizades</b><span class="n-text-muted">Gerencie contas salvas, troque senhas, apague contas ou adicione amigos por ID.</span></div>' +
        '<button type="button" id="wx-open-cloud-settings-btn" class="px-3 py-1.5 rounded-lg n-accent-bg text-neutral-950 font-semibold">Abrir Gerenciador</button>';
      const inner = box.firstElementChild || box;
      inner.insertBefore(banner, inner.firstChild);
      banner.querySelector('#wx-open-cloud-settings-btn')?.addEventListener('click', () => {
        (window as any).closeAllModals?.();
        setSettingsTab('accounts');
      });
    };

    window.__worxOpenNotifications = () => {
      setNotificationsOpen(true);
    };
  }, [syncWorkspaceToServer]);

  // Listen to Online / Offline transitions
  useEffect(() => {
    async function handleOnline() {
      setIsOnline(true);
      const user = currentUserRef.current;
      if (!user) return;
      const pending = await getOfflinePendingSync(user.id);
      if (pending) {
        await syncWorkspaceToServer(pending.workspaceData, true);
        showToast('Conexão restaurada — alterações offline sincronizadas!');
      }
    }
    function handleOffline() {
      setIsOnline(false);
      showToast('Modo Offline: alterações serão salvas localmente e sincronizadas depois.');
    }
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [showToast, syncWorkspaceToServer]);

  // Stream local mouse cursor coordinates to active room participants
  useEffect(() => {
    const scroller = document.getElementById('document-scroller');
    if (!scroller || !activeRoom) return;

    function onMouseMove(e: MouseEvent) {
      const ws = wsRef.current;
      const room = activeRoomRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !room) return;
      const now = Date.now();
      if (now - lastCursorSentRef.current < 45) return;
      lastCursorSentRef.current = now;

      const rect = scroller!.getBoundingClientRect();
      const x = e.clientX - rect.left + scroller!.scrollLeft;
      const y = e.clientY - rect.top + scroller!.scrollTop;
      const blockEl = (e.target as HTMLElement | null)?.closest?.('[data-wrapper-id]');
      const blockId = blockEl?.getAttribute('data-wrapper-id') || null;

      ws.send(
        JSON.stringify({
          type: 'cursor:move',
          roomId: room.roomId,
          x,
          y,
          blockId,
          pageId: room.pageId,
        })
      );
    }

    scroller.addEventListener('mousemove', onMouseMove);
    return () => scroller.removeEventListener('mousemove', onMouseMove);
  }, [activeRoom?.roomId]);

  // Collaboration Actions
  async function handleStartHosting(selectedPageId?: string) {
    if (!currentUser) {
      setShowAuthModal(true);
      return;
    }
    const page = selectedPageId
      ? window.WorxCloudBridge?.getPageById?.(selectedPageId) ||
        window.WorxCloudBridge?.getCurrentPage?.()
      : window.WorxCloudBridge?.getCurrentPage?.();
    if (!page) {
      showToast('Abra ou selecione uma página para compartilhar ao vivo.');
      return;
    }
    try {
      window.WorxCloudBridge?.selectPage?.(page.id);
      const res = await apiFetch<{ room: RoomSummary }>('/api/collab/host/start', {
        method: 'POST',
        body: JSON.stringify({
          pageId: page.id,
          pageTitle: page.title || 'Projeto Compartilhado',
          projectData: page,
        }),
      });
      await refreshSession();
      wsRef.current?.send(JSON.stringify({ type: 'room:join', roomId: res.room.roomId }));
      showToast(`Servidor ao vivo ativo para "${page.title || 'Sem título'}"!`);
    } catch (err: any) {
      showToast(err?.message || 'Erro ao iniciar servidor compartilhado.');
    }
  }

  async function handleStopHosting(roomId: string) {
    try {
      await apiFetch('/api/collab/host/stop', {
        method: 'POST',
        body: JSON.stringify({ roomId }),
      });
      wsRef.current?.send(JSON.stringify({ type: 'room:leave', roomId }));
      setActiveRoom(null);
      setCursors({});
      window.WorxCloudBridge?.setReadOnly(false);
      await refreshSession();
      showToast('Servidor compartilhado encerrado.');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao encerrar servidor.');
    }
  }

  async function handleInviteUser(roomId: string, identifier: string, role: 'editor' | 'viewer') {
    try {
      const res = await apiFetch<{ room: RoomSummary }>('/api/collab/invite', {
        method: 'POST',
        body: JSON.stringify({ roomId, targetIdentifier: identifier, role }),
      });
      setActiveRoom((prev) =>
        prev && prev.roomId === roomId ? { ...prev, guests: res.room.guests } : prev
      );
      showToast('Convite enviado em tempo real!');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao convidar.');
    }
  }

  async function handleUpdatePermission(
    roomId: string,
    targetUserId: string,
    patch: { role?: 'editor' | 'viewer' | 'remove'; canChat?: boolean; canComment?: boolean }
  ) {
    try {
      const res = await apiFetch<{ room: RoomSummary }>('/api/collab/permission', {
        method: 'POST',
        body: JSON.stringify({ roomId, targetUserId, ...patch }),
      });
      setActiveRoom((prev) =>
        prev && prev.roomId === roomId ? { ...prev, guests: res.room.guests } : prev
      );
      showToast('Permissão atualizada!');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao atualizar permissão.');
    }
  }

  async function handleJoinRoom(roomId: string) {
    setNotificationsOpen(false);
    setCollabModalTab(null);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room:join', roomId }));
      return;
    }
    try {
      const res = await apiFetch<{ room: RoomFullState }>(`/api/collab/room/${encodeURIComponent(roomId)}`);
      setActiveRoom(res.room);
      window.WorxCloudBridge?.openSharedPage(res.room.projectData, !canEditDocument(res.room.role));
    } catch (err: any) {
      showToast(err?.message || 'Não foi possível entrar na sala.');
    }
  }

  async function handleLeaveRoom() {
    if (!activeRoom) return;
    wsRef.current?.send(JSON.stringify({ type: 'room:leave', roomId: activeRoom.roomId }));
    setActiveRoom(null);
    setCursors({});
    window.WorxCloudBridge?.setReadOnly(false);
    if (currentUser) {
      const res = await apiFetch<{ workspaceData: Record<string, unknown> | null }>('/api/workspace');
      await window.WorxCloudBridge?.boot(currentUser.id, res.workspaceData || null);
    }
    showToast('Você saiu do projeto compartilhado.');
  }

  function handleSendChat(text: string) {
    if (!activeRoom || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: 'chat:send', roomId: activeRoom.roomId, text }));
  }

  function handleCreateSnapshot() {
    if (!activeRoom || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(
      JSON.stringify({
        type: 'snapshot:create',
        roomId: activeRoom.roomId,
        label: `Snapshot ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`,
      })
    );
    showToast('Snapshot salvo na sessão!');
  }

  function handleRestoreSnapshot(snapshotId: string) {
    if (!activeRoom || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(
      JSON.stringify({ type: 'snapshot:restore', roomId: activeRoom.roomId, snapshotId })
    );
    showToast('Versão restaurada!');
  }

  const unreadNotifCount =
    (currentUser?.notifications?.filter((n) => !n.read).length || 0) + incomingRequests.length;

  const activeGuestConfig =
    activeRoom && currentUser
      ? activeRoom.guests.find((g) => g.userId === currentUser.id) || null
      : null;

  return (
    <>
      {/* Auth Gate on first load if not signed in and not offline mode */}
      {booted && !currentUser && !offlineGuestMode && (
        <AuthScreen
          savedAccounts={savedAccounts}
          importOfflineWorkspace={false}
          onAuthenticated={applySessionPayload}
          onContinueOffline={() => {
            setOfflineGuestMode(true);
            showToast('Modo offline local ativado. Entre ou crie conta quando quiser sincronizar.');
          }}
        />
      )}

      {/* Add-account modal triggered from Settings */}
      {showAuthModal && (
        <AuthScreen
          savedAccounts={savedAccounts}
          initialMode={authModalMode}
          allowClose
          importOfflineWorkspace={offlineGuestMode}
          onClose={() => setShowAuthModal(false)}
          onAuthenticated={applySessionPayload}
          onContinueOffline={() => setShowAuthModal(false)}
        />
      )}

      {/* Topbar Portal Inside WorxStudios Header */}
      {topbarSlot &&
        createPortal(
          <div className="flex items-center gap-1 text-[11px]">
            {!isOnline && (
              <span
                className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 flex items-center gap-1"
                title="Alterações salvas localmente no modo offline"
              >
                <WifiOff className="w-3 h-3" /> Offline
              </span>
            )}
            {isOnline && hasPendingSync && (
              <button
                type="button"
                onClick={async () => {
                  const snap = window.WorxCloudBridge?.getWorkspaceSnapshot?.();
                  if (snap) await syncWorkspaceToServer(snap, true);
                }}
                className="px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-300 flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" /> Sincronizar
              </button>
            )}

            {currentUser ? (
              <>
                <button
                  type="button"
                  onClick={() => setCollabModalTab('collab')}
                  title="Colaboração ao vivo e servidor do anfitrião"
                  className={`px-2 py-1 rounded-md border flex items-center gap-1 transition whitespace-nowrap ${
                    activeRoom?.isHosting
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 font-semibold'
                      : 'n-border n-hover n-text-sec'
                  }`}
                >
                  <Radio className={`w-3 h-3 ${activeRoom?.isHosting ? 'text-emerald-400' : ''}`} />
                  <span className="hidden sm:inline">
                    {activeRoom
                      ? activeRoom.hostUserId === currentUser.id
                        ? `Servidor (${activeRoom.onlineUsers.length})`
                        : 'Ao Vivo'
                      : 'Ao Vivo'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setCollabModalTab('history')}
                  title="Histórico de Edição Colaborativo"
                  className="p-1 rounded-md border n-border n-hover n-text-sec"
                  aria-label="Histórico de Edição"
                >
                  <History className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setSettingsTab('friends')}
                  title="Amigos e Convites"
                  className="p-1 rounded-md border n-border n-hover n-text-sec relative"
                  aria-label="Amigos"
                >
                  <Users className="w-3.5 h-3.5" />
                  {incomingRequests.length > 0 && (
                    <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-rose-500" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setNotificationsOpen(true)}
                  title="Notificações"
                  className="p-1 rounded-md border n-border n-hover n-text-sec relative"
                  aria-label="Notificações"
                >
                  <Bell className="w-3.5 h-3.5" />
                  {unreadNotifCount > 0 && (
                    <span className="absolute -top-1 -right-1 px-1 rounded-full bg-rose-500 text-white text-[9px] leading-tight wx-tabular">
                      {unreadNotifCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setProfileTarget(currentUser.id)}
                  title={`Perfil (${currentUser.handle})`}
                  className="pl-1 pr-2 py-0.5 rounded-full border n-border n-bg-card n-hover flex items-center gap-1.5"
                >
                  <UserAvatar
                    name={currentUser.displayName}
                    avatar={currentUser.avatar}
                    shape={currentUser.avatarShape}
                    adjust={currentUser.avatarAdjust}
                    color={currentUser.color}
                    size={20}
                  />
                  <span className="hidden md:inline font-medium n-text max-w-[90px] truncate">
                    {currentUser.displayName}
                  </span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAuthModalMode('login');
                  setShowAuthModal(true);
                }}
                className="px-2.5 py-1 rounded-md n-accent-bg text-neutral-950 font-semibold flex items-center gap-1"
              >
                <UserIcon className="w-3 h-3" /> Entrar / Conta
              </button>
            )}
          </div>,
          topbarSlot
        )}

      {/* Sidebar Account Slot */}
      {sidebarSlot &&
        createPortal(
          currentUser ? (
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => setProfileTarget(currentUser.id)}
                className="flex items-center gap-2 min-w-0 flex-1 text-left p-1 rounded-lg n-hover"
              >
                <UserAvatar
                  name={currentUser.displayName}
                  avatar={currentUser.avatar}
                  shape={currentUser.avatarShape}
                  adjust={currentUser.avatarAdjust}
                  color={currentUser.color}
                  size={28}
                />
                <div className="min-w-0">
                  <div className="font-semibold n-text truncate leading-tight">
                    {currentUser.displayName}
                  </div>
                  <div className="text-[10px] n-text-muted truncate wx-tabular">
                    {currentUser.handle} · {currentUser.id}
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setSettingsTab('accounts')}
                title="Gerenciar Contas (até 5) & Amizades"
                aria-label="Gerenciar Contas e Amizades"
                className="p-1.5 rounded-lg border n-border n-hover n-text-sec shrink-0"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setAuthModalMode('login');
                setShowAuthModal(true);
              }}
              className="w-full py-1.5 px-2.5 rounded-lg n-accent-bg text-neutral-950 font-semibold text-xs flex items-center justify-center gap-1.5"
            >
              <UserIcon className="w-3.5 h-3.5" /> Entrar / Criar Conta
            </button>
          ),
          sidebarSlot
        )}

      {/* Compact Live Session Strip inside Editor */}
      {liveBarSlot &&
        activeRoom &&
        currentUser &&
        createPortal(
          <div className="mb-3 px-3 py-1.5 rounded-xl border n-border n-bg-sidebar/90 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  activeRoom.isHosting ? 'bg-emerald-400 wx-live-dot' : 'bg-amber-400'
                }`}
              />
              <span className="font-semibold n-text truncate">
                {activeRoom.pageTitle || 'Arquivo Compartilhado'}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-white/10 font-mono text-[10px] n-text-sec shrink-0">
                {activeRoom.hostUserId === currentUser.id
                  ? 'Anfitrião · Ao Vivo'
                  : activeRoom.role === 'editor'
                  ? 'Editando Ao Vivo'
                  : 'Apenas Visualizando'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="flex items-center -space-x-1">
                {activeRoom.onlineUsers.slice(0, 5).map((u) => (
                  <span
                    key={u.userId}
                    title={u.displayName}
                    className="w-4 h-4 rounded-full border border-black/40 text-[9px] font-bold flex items-center justify-center text-neutral-950"
                    style={{ backgroundColor: u.color }}
                  >
                    {u.displayName.charAt(0).toUpperCase()}
                  </span>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setCollabModalTab('collab')}
                className="px-2 py-0.5 rounded-lg border n-border n-hover n-text-sec"
              >
                Gerenciar
              </button>
            </div>
          </div>,
          liveBarSlot
        )}

      {/* Live Remote Cursors inside #document-scroller */}
      {activeRoom && <LiveCursorsLayer cursors={cursors} />}

      {/* Minimalist Compact Team Chat during Live Session */}
      {activeRoom && currentUser && (
        <CompactChatWidget
          room={activeRoom}
          currentUserId={currentUser.id}
          canChat={canSendChat(activeRoom.role, activeGuestConfig)}
          open={chatOpen}
          unreadCount={chatUnread}
          onToggleOpen={() => {
            setChatOpen((v) => !v);
            setChatUnread(0);
          }}
          onSendMessage={handleSendChat}
        />
      )}

      {/* Social Profile & Community Feed Modal */}
      {profileTarget && currentUser && (
        <ProfileModal
          currentUser={currentUser}
          targetIdentifier={profileTarget}
          friends={friends}
          liveEvent={liveEvent}
          onClose={() => setProfileTarget(null)}
          onProfileUpdated={(updated) => {
            setCurrentUser((prev) => (prev ? { ...prev, ...updated } : prev));
            refreshSession();
          }}
          onFriendAdded={refreshSession}
          onOpenProfile={(id) => setProfileTarget(id)}
          onInviteToProject={(u) => {
            setProfileTarget(null);
            setPreselectedInviteId(u.id);
            setCollabModalTab('collab');
          }}
          showToast={showToast}
        />
      )}

      {/* Settings: 5 Accounts Manager, Friends, Sync & Push */}
      {settingsTab && (
        <SettingsAndFriendsModal
          initialTab={settingsTab}
          currentUser={currentUser}
          savedAccounts={savedAccounts}
          friends={friends}
          incomingRequests={incomingRequests}
          outgoingRequests={outgoingRequests}
          isOnline={isOnline}
          hasPendingSync={hasPendingSync}
          onSessionUpdate={applySessionPayload}
          onRefreshSession={refreshSession}
          onOpenAddAccount={() => {
            setSettingsTab(null);
            setAuthModalMode('login');
            setShowAuthModal(true);
          }}
          onOpenProfile={(id) => {
            setSettingsTab(null);
            setProfileTarget(id);
          }}
          onInviteToProject={(targetId) => {
            setSettingsTab(null);
            setPreselectedInviteId(targetId);
            setCollabModalTab('collab');
          }}
          onSyncNow={async () => {
            const snap = window.WorxCloudBridge?.getWorkspaceSnapshot?.();
            if (snap) {
              await syncWorkspaceToServer(snap, true);
              showToast('Workspace sincronizado!');
            }
          }}
          onClose={() => setSettingsTab(null)}
          showToast={showToast}
        />
      )}

      {/* Live Host Collaboration & Edit History Modal */}
      {collabModalTab && currentUser && (
        <CollabSessionModal
          initialTab={collabModalTab}
          currentUser={currentUser}
          activeRoom={activeRoom}
          availableRooms={rooms}
          workspacePages={window.WorxCloudBridge?.getWorkspacePagesSummary?.() || []}
          currentPageId={window.WorxCloudBridge?.getCurrentPage?.()?.id}
          friends={friends}
          preselectedInviteId={preselectedInviteId}
          onStartHosting={handleStartHosting}
          onStopHosting={handleStopHosting}
          onInviteUser={handleInviteUser}
          onUpdatePermission={handleUpdatePermission}
          onJoinRoom={handleJoinRoom}
          onLeaveRoom={handleLeaveRoom}
          onCreateSnapshot={handleCreateSnapshot}
          onRestoreSnapshot={handleRestoreSnapshot}
          onClose={() => {
            setCollabModalTab(null);
            setPreselectedInviteId('');
          }}
        />
      )}

      {/* Real-time Notifications Center */}
      {notificationsOpen && currentUser && (
        <NotificationsModal
          notifications={currentUser.notifications || []}
          incomingRequests={incomingRequests}
          onMarkAllRead={async () => {
            try {
              const res = await apiFetch<{ notifications: NotificationItem[] }>(
                '/api/notifications/read',
                { method: 'POST', body: JSON.stringify({}) }
              );
              setCurrentUser((prev) =>
                prev ? { ...prev, notifications: res.notifications } : prev
              );
            } catch {
              // Ignore
            }
          }}
          onRespondFriend={async (requestId, accept) => {
            await apiFetch('/api/friends/respond', {
              method: 'POST',
              body: JSON.stringify({ requestId, accept }),
            });
            await refreshSession();
            showToast(accept ? 'Amizade aceita!' : 'Solicitação recusada.');
          }}
          onJoinRoom={handleJoinRoom}
          onClose={() => setNotificationsOpen(false)}
        />
      )}
    </>
  );
}
