import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Radio,
  Users,
  Send,
  History,
  MessageSquare,
  ShieldCheck,
  Eye,
  Edit3,
  Trash2,
  Star,
  UserPlus,
  Bell,
  Check,
  Minimize2,
  Maximize2,
  Camera,
  RotateCcw,
  LogOut,
  Power,
  FileText,
} from 'lucide-react';
import { formatTimeAgo } from '../lib/api';
import type { EditHistoryEntry } from '../lib/domain';
import type {
  ChatMessage,
  FriendProfile,
  FriendRequestView,
  NotificationItem,
  RemoteCursor,
  RoomFullState,
  RoomSummary,
  SessionUser,
  WorkspacePageSummary,
} from '../lib/types';
import { UserAvatar } from './UserAvatar';

// 1. LIVE CURSORS LAYER PORTALED INTO #document-scroller
export const LiveCursorsLayer: React.FC<{
  cursors: Record<string, RemoteCursor>;
}> = ({ cursors }) => {
  const [hostEl, setHostEl] = useState<HTMLElement | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    setHostEl(document.getElementById('document-scroller'));
    const timer = setInterval(() => setNow(Date.now()), 2000);
    return () => clearInterval(timer);
  }, []);

  if (!hostEl) return null;

  const activeCursors = Object.values(cursors).filter((c) => now - c.lastSeen < 15000);
  if (activeCursors.length === 0) return null;

  return createPortal(
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden z-[45]"
    >
      {activeCursors.map((c) => (
        <div
          key={c.userId}
          className="absolute top-0 left-0 flex items-start gap-1 will-change-transform"
          style={{
            transform: `translate3d(${Math.round(c.x)}px, ${Math.round(c.y)}px, 0)`,
            transition: 'transform 65ms linear',
          }}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 18 18"
            fill="none"
            className="drop-shadow-md shrink-0"
          >
            <path
              d="M2.5 1.8L15.2 7.4L9.3 9.7L7.1 15.6L2.5 1.8Z"
              fill={c.color}
              stroke="#0D0D0F"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
          </svg>
          <span
            className="px-1.5 py-0.5 rounded-md text-[10px] font-medium leading-none shadow-sm whitespace-nowrap"
            style={{
              backgroundColor: c.color,
              color: '#09090B',
              opacity: 0.92,
              marginTop: '11px',
              marginLeft: '-2px',
            }}
          >
            {c.displayName}
          </span>
        </div>
      ))}
    </div>,
    hostEl
  );
};

// 2. MINIMALIST COMPACT TEAM CHAT WIDGET
export const CompactChatWidget: React.FC<{
  room: RoomFullState;
  currentUserId: string;
  canChat: boolean;
  open: boolean;
  unreadCount: number;
  onToggleOpen: () => void;
  onSendMessage: (text: string) => void;
}> = ({ room, currentUserId, canChat, open, unreadCount, onToggleOpen, onSendMessage }) => {
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, room.chatMessages.length]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const clean = text.trim();
    if (!clean) return;
    onSendMessage(clean);
    setText('');
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={onToggleOpen}
        className="fixed bottom-9 left-3 md:bottom-10 md:left-[274px] z-[40] md:z-[58] px-3 py-1.5 rounded-full n-bg-popup border n-border-strong n-shadow flex items-center gap-2 text-[11px] font-medium n-text hover:n-accent-border transition"
      >
        <MessageSquare className="w-3.5 h-3.5 n-accent-text" />
        <span>Chat da Equipe</span>
        {unreadCount > 0 && (
          <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-bold wx-tabular">
            {unreadCount}
          </span>
        )}
      </button>
    );
  }

  return (
    <div className="fixed bottom-9 left-3 md:bottom-10 md:left-[274px] z-[40] md:z-[58] w-[288px] max-w-[calc(100vw-1.5rem)] n-bg-popup border n-border-strong rounded-2xl n-shadow overflow-hidden flex flex-col text-xs animate-pop">
      <div className="px-3 py-2 border-b n-border n-bg-sidebar flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0 wx-live-dot" />
          <span className="font-semibold truncate n-text">Chat · {room.pageTitle || 'Projeto'}</span>
        </div>
        <button
          type="button"
          onClick={onToggleOpen}
          aria-label="Minimizar chat"
          className="p-1 rounded n-hover n-text-sec"
        >
          <Minimize2 className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="h-56 overflow-y-auto p-2.5 space-y-2">
        {room.chatMessages.length === 0 ? (
          <div className="text-center py-10 text-[11px] n-text-muted">
            Sem mensagens ainda. Converse em tempo real com a equipe.
          </div>
        ) : (
          room.chatMessages.map((msg: ChatMessage) => {
            const mine = msg.userId === currentUserId;
            return (
              <div
                key={msg.id}
                className={`p-2 rounded-xl border text-[11.5px] ${
                  mine ? 'n-bg-card n-border-strong ml-3' : 'n-bg-sidebar n-border mr-3'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[11px] truncate">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: msg.color }}
                    />
                    <span style={{ color: msg.color }}>{msg.displayName}</span>
                  </span>
                  <span className="text-[9.5px] n-text-muted wx-tabular shrink-0">
                    {new Date(msg.createdAt).toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <p className="n-text-sec whitespace-pre-wrap break-words leading-snug">{msg.text}</p>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={submit} className="p-2 border-t n-border flex items-center gap-1.5">
        <input
          type="text"
          disabled={!canChat}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={canChat ? 'Mensagem rápida...' : 'Chat restrito pelo anfitrião'}
          className="flex-1 px-2.5 py-1.5 rounded-xl border n-border n-bg-main n-text outline-none text-[11.5px] disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!canChat || !text.trim()}
          aria-label="Enviar mensagem"
          className="p-1.5 rounded-xl n-accent-bg text-neutral-950 disabled:opacity-40"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
};

// 3. HOST SERVER, PERMISSIONS & EDIT HISTORY MODAL
export const CollabSessionModal: React.FC<{
  initialTab?: 'collab' | 'history';
  currentUser: SessionUser;
  activeRoom: RoomFullState | null;
  availableRooms: RoomSummary[];
  workspacePages: WorkspacePageSummary[];
  currentPageId?: string;
  friends: FriendProfile[];
  preselectedInviteId?: string;
  onStartHosting: (pageId?: string) => Promise<void>;
  onStopHosting: (roomId: string) => Promise<void>;
  onInviteUser: (roomId: string, identifier: string, role: 'editor' | 'viewer') => Promise<void>;
  onUpdatePermission: (
    roomId: string,
    targetUserId: string,
    patch: { role?: 'editor' | 'viewer' | 'remove'; canChat?: boolean; canComment?: boolean }
  ) => Promise<void>;
  onJoinRoom: (roomId: string) => Promise<void>;
  onLeaveRoom: () => void;
  onCreateSnapshot: () => void;
  onRestoreSnapshot: (snapshotId: string) => void;
  onClose: () => void;
}> = ({
  initialTab = 'collab',
  currentUser,
  activeRoom,
  availableRooms,
  workspacePages,
  currentPageId,
  friends,
  preselectedInviteId = '',
  onStartHosting,
  onStopHosting,
  onInviteUser,
  onUpdatePermission,
  onJoinRoom,
  onLeaveRoom,
  onCreateSnapshot,
  onRestoreSnapshot,
  onClose,
}) => {
  const [tab, setTab] = useState<'collab' | 'history'>(initialTab);
  const [inviteId, setInviteId] = useState(preselectedInviteId);
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [selectedPageId, setSelectedPageId] = useState<string>(
    activeRoom?.pageId || currentPageId || workspacePages[0]?.id || ''
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!selectedPageId && workspacePages.length > 0) {
      setSelectedPageId(currentPageId || workspacePages[0].id);
    }
  }, [currentPageId, workspacePages, selectedPageId]);

  const isHost = activeRoom ? activeRoom.hostUserId === currentUser.id : false;
  const sortedFriends = [...friends].sort((a, b) => Number(b.favorite) - Number(a.favorite));
  const selectedPageMeta = workspacePages.find((p) => p.id === selectedPageId) || workspacePages[0];
  const historyList: EditHistoryEntry[] = activeRoom
    ? activeRoom.editHistory
    : currentUser.editHistory || [];

  async function submitInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRoom || !inviteId.trim()) return;
    setBusy(true);
    try {
      await onInviteUser(activeRoom.roomId, inviteId.trim(), inviteRole);
      setInviteId('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/65 backdrop-blur-sm flex items-start justify-center p-3 sm:p-6 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl n-bg-popup border n-border-strong rounded-2xl n-shadow overflow-hidden animate-pop my-auto text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b n-border n-bg-sidebar flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio
              className={`w-4 h-4 ${
                activeRoom?.isHosting ? 'text-emerald-400' : 'n-accent-text'
              }`}
            />
            <div>
              <h2
                className="text-sm font-semibold n-text"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Colaboração em Tempo Real & Histórico
              </h2>
              <p className="text-[11px] n-text-muted">
                O dispositivo do anfitrião mantém o projeto conectado ao vivo para os convidados.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar colaboração"
            className="p-1.5 rounded-lg n-hover n-text-sec"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-2 border-b n-border flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('collab')}
            className={`px-3 py-2 border-b-2 font-medium flex items-center gap-1.5 ${
              tab === 'collab' ? 'n-accent-border n-text font-semibold' : 'border-transparent n-text-sec'
            }`}
          >
            <Users className="w-3.5 h-3.5" /> Servidor & Permissões
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`px-3 py-2 border-b-2 font-medium flex items-center gap-1.5 ${
              tab === 'history' ? 'n-accent-border n-text font-semibold' : 'border-transparent n-text-sec'
            }`}
          >
            <History className="w-3.5 h-3.5" /> Histórico de Edição ({historyList.length})
          </button>
        </div>

        <div className="p-5 max-h-[75vh] overflow-y-auto space-y-4">
          {tab === 'collab' && (
            <>
              {/* Active Session Card */}
              {activeRoom ? (
                <div className="p-4 rounded-2xl border n-accent-border n-bg-card space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            activeRoom.isHosting ? 'bg-emerald-400 wx-live-dot' : 'bg-amber-400'
                          }`}
                        />
                        <span className="font-semibold text-sm n-text">
                          {activeRoom.pageTitle || 'Projeto Compartilhado'}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white/10 font-mono text-[10px] n-text-sec">
                          {activeRoom.roomId}
                        </span>
                      </div>
                      <div className="text-[11px] n-text-muted mt-0.5">
                        {isHost
                          ? 'Você é o Anfitrião (Servidor Ativo neste dispositivo)'
                          : `Anfitrião: ${activeRoom.hostProfile?.displayName || ''} (${activeRoom.hostProfile?.handle || ''}) · Sua permissão: ${
                              activeRoom.role === 'editor' ? 'Editar' : 'Apenas Visualizar'
                            }`}
                      </div>
                    </div>

                    {isHost ? (
                      <button
                        type="button"
                        onClick={() => onStopHosting(activeRoom.roomId)}
                        className="px-3 py-1.5 rounded-xl border border-rose-500/35 text-rose-400 n-hover flex items-center gap-1.5 font-medium"
                      >
                        <Power className="w-3.5 h-3.5" /> Encerrar Servidor
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onLeaveRoom}
                        className="px-3 py-1.5 rounded-xl border n-border n-hover flex items-center gap-1.5"
                      >
                        <LogOut className="w-3.5 h-3.5" /> Sair da Sessão
                      </button>
                    )}
                  </div>

                  {/* Host File Selector / Switcher */}
                  {isHost && workspacePages.length > 0 && (
                    <div className="pt-2 border-t n-border flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <FileText className="w-3.5 h-3.5 n-accent-text shrink-0" />
                        <span className="text-[11px] n-text-sec shrink-0">Arquivo compartilhado:</span>
                        <select
                          aria-label="Selecionar arquivo compartilhado"
                          value={selectedPageId}
                          onChange={(e) => setSelectedPageId(e.target.value)}
                          className="flex-1 min-w-[160px] px-2.5 py-1 rounded-lg border n-border n-bg-main n-text outline-none text-[11px]"
                        >
                          {workspacePages.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title} {p.folderName ? `(${p.folderName})` : ''} · {p.blocksCount} bloco(s)
                            </option>
                          ))}
                        </select>
                      </div>
                      {selectedPageId && selectedPageId !== activeRoom.pageId && (
                        <button
                          type="button"
                          onClick={() => onStartHosting(selectedPageId)}
                          className="px-3 py-1 rounded-lg n-accent-bg text-neutral-950 font-semibold text-[11px]"
                        >
                          Trocar Arquivo
                        </button>
                      )}
                    </div>
                  )}

                  {/* Online Participants Strip */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {activeRoom.onlineUsers.map((u) => (
                      <span
                        key={u.userId}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border n-border n-bg-sidebar text-[11px]"
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: u.color }}
                        />
                        <span className="font-medium n-text">{u.displayName}</span>
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-2xl border n-border n-bg-card space-y-3">
                  <div>
                    <div className="font-semibold text-sm n-text">
                      Escolher Arquivo / Página para Compartilhar ao Vivo
                    </div>
                    <div className="text-[11px] n-text-muted mt-0.5">
                      Selecione exatamente qual arquivo do seu workspace deseja abrir para edição ou visualização em tempo real.
                    </div>
                  </div>

                  {workspacePages.length > 0 && (
                    <div className="space-y-1.5">
                      <label className="block text-[11px] n-text-sec font-medium" htmlFor="collab-file-select">
                        Arquivo selecionado para os convidados:
                      </label>
                      <select
                        id="collab-file-select"
                        value={selectedPageId}
                        onChange={(e) => setSelectedPageId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border n-border n-bg-main n-text outline-none focus:n-accent-border text-xs"
                      >
                        {workspacePages.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title} {p.folderName ? `— Pasta: ${p.folderName}` : ''} ({p.blocksCount} blocos)
                          </option>
                        ))}
                      </select>
                      {selectedPageMeta && (
                        <div className="px-3 py-2 rounded-xl border n-border n-bg-sidebar flex items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0">
                            <div className="font-semibold n-text truncate flex items-center gap-1.5">
                              <FileText className="w-3.5 h-3.5 n-accent-text shrink-0" />
                              {selectedPageMeta.title}
                            </div>
                            <div className="n-text-muted">
                              {selectedPageMeta.folderName ? `${selectedPageMeta.folderName} · ` : ''}
                              {selectedPageMeta.blocksCount} bloco(s)
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded bg-white/10 font-mono text-[10px] n-text-sec shrink-0">
                            Pronto
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => onStartHosting(selectedPageId || undefined)}
                      className="px-4 py-2 rounded-xl n-accent-bg text-neutral-950 font-semibold flex items-center gap-1.5"
                    >
                      <Radio className="w-3.5 h-3.5" /> Iniciar Servidor Ao Vivo
                    </button>
                  </div>
                </div>
              )}

              {/* Host Controls: Invite by ID & Friends + Permissions */}
              {activeRoom && isHost && (
                <>
                  <form onSubmit={submitInvite} className="p-4 rounded-2xl border n-border n-bg-card space-y-3">
                    <div className="font-semibold n-text flex items-center gap-1.5">
                      <UserPlus className="w-3.5 h-3.5 n-accent-text" /> Convidar Convidado por ID Único ou @
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={inviteId}
                        onChange={(e) => setInviteId(e.target.value)}
                        placeholder="ID único (WX-XXXXXX) ou @usuário"
                        className="flex-1 min-w-[180px] px-3 py-1.5 rounded-xl border n-border n-bg-main outline-none"
                      />
                      <select
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.target.value as 'editor' | 'viewer')}
                        className="px-2.5 py-1.5 rounded-xl border n-border n-bg-main outline-none"
                      >
                        <option value="editor">Pode Editar</option>
                        <option value="viewer">Apenas Visualizar</option>
                      </select>
                      <button
                        type="submit"
                        disabled={busy || !inviteId.trim()}
                        className="px-4 py-1.5 rounded-xl n-accent-bg text-neutral-950 font-semibold disabled:opacity-50"
                      >
                        Convidar
                      </button>
                    </div>

                    {/* Quick Invite from Saved/Favorite Friends */}
                    {sortedFriends.length > 0 && (
                      <div className="pt-1">
                        <div className="text-[10.5px] n-text-muted mb-1.5">
                          Convite rápido da lista de amigos:
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {sortedFriends.slice(0, 8).map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => onInviteUser(activeRoom.roomId, f.id, inviteRole)}
                              className="px-2.5 py-1 rounded-xl border n-border n-bg-sidebar n-hover flex items-center gap-1.5"
                            >
                              {f.favorite && <Star className="w-3 h-3 text-amber-400 fill-amber-400" />}
                              <span>{f.displayName}</span>
                              <span className="text-[10px] n-text-muted">{f.id}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </form>

                  {/* Guest Permissions Matrix */}
                  <div className="space-y-2">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider n-text-muted">
                      Convidados & Permissões Avançadas ({activeRoom.guests.length})
                    </div>
                    {activeRoom.guests.length === 0 ? (
                      <div className="p-4 rounded-xl border n-border n-bg-card text-center n-text-muted">
                        Nenhum convidado adicionado ainda.
                      </div>
                    ) : (
                      activeRoom.guests.map((g) => (
                        <div
                          key={g.userId}
                          className="p-3 rounded-xl border n-border n-bg-card flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserAvatar
                              name={g.displayName}
                              avatar={g.avatar}
                              shape={g.avatarShape}
                              color={g.color}
                              size={30}
                            />
                            <div className="min-w-0">
                              <div className="font-semibold n-text truncate flex items-center gap-1.5">
                                {g.displayName}
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    g.online ? 'bg-emerald-400' : 'bg-neutral-500'
                                  }`}
                                />
                              </div>
                              <div className="text-[10.5px] n-text-muted wx-tabular">
                                {g.handle} · {g.userId}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                onUpdatePermission(activeRoom.roomId, g.userId, {
                                  role: g.role === 'editor' ? 'viewer' : 'editor',
                                })
                              }
                              className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 ${
                                g.role === 'editor'
                                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                                  : 'n-border n-bg-sidebar n-text-sec'
                              }`}
                            >
                              {g.role === 'editor' ? (
                                <>
                                  <Edit3 className="w-3 h-3" /> Editar
                                </>
                              ) : (
                                <>
                                  <Eye className="w-3 h-3" /> Visualizar
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                onUpdatePermission(activeRoom.roomId, g.userId, {
                                  canChat: !g.canChat,
                                })
                              }
                              className={`px-2 py-1 rounded-lg border text-[11px] ${
                                g.canChat ? 'n-border n-text' : 'n-border n-text-muted opacity-50 line-through'
                              }`}
                            >
                              Chat
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                onUpdatePermission(activeRoom.roomId, g.userId, { role: 'remove' })
                              }
                              title="Remover convidado"
                              className="p-1.5 rounded-lg border n-border n-hover text-rose-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}

              {/* Available Shared Rooms */}
              {availableRooms.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider n-text-muted">
                    Projetos Compartilhados ({availableRooms.length})
                  </div>
                  {availableRooms.map((r) => (
                    <div
                      key={r.roomId}
                      className="p-3 rounded-xl border n-border n-bg-card flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold n-text truncate flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full ${
                              r.isHosting ? 'bg-emerald-400' : 'bg-neutral-500'
                            }`}
                          />
                          {r.pageTitle || 'Projeto'}
                        </div>
                        <div className="text-[10.5px] n-text-muted">
                          Anfitrião: {r.hostProfile?.displayName || r.hostUserId} ·{' '}
                          {r.role === 'host'
                            ? 'Anfitrião'
                            : r.role === 'editor'
                            ? 'Editar'
                            : 'Visualizar'}{' '}
                          · {r.isHosting ? 'Online' : 'Pausado'}
                        </div>
                      </div>
                      {activeRoom?.roomId !== r.roomId && (
                        <button
                          type="button"
                          disabled={!r.isHosting && r.hostUserId !== currentUser.id}
                          onClick={() => onJoinRoom(r.roomId)}
                          className="px-3 py-1 rounded-lg n-accent-bg text-neutral-950 font-semibold disabled:opacity-40"
                        >
                          Conectar
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'history' && (
            <div className="space-y-4">
              {activeRoom && (
                <div className="flex items-center justify-between gap-2 p-3 rounded-xl border n-border n-bg-card">
                  <div>
                    <div className="font-semibold n-text">Snapshots da Sessão Ao Vivo</div>
                    <div className="text-[11px] n-text-muted">
                      Salve marcos de versão durante o trabalho em equipe.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onCreateSnapshot}
                    className="px-3 py-1.5 rounded-xl n-accent-bg text-neutral-950 font-semibold flex items-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" /> Salvar Snapshot
                  </button>
                </div>
              )}

              {activeRoom && activeRoom.snapshots.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider n-text-muted">
                    Snapshots Salvos
                  </div>
                  {activeRoom.snapshots.map((snap) => (
                    <div
                      key={snap.id}
                      className="p-2.5 rounded-xl border n-border n-bg-card flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-semibold n-text">{snap.label}</div>
                        <div className="text-[10.5px] n-text-muted">
                          Por {snap.byName} · {formatTimeAgo(snap.createdAt)}
                        </div>
                      </div>
                      {isHost && (
                        <button
                          type="button"
                          onClick={() => onRestoreSnapshot(snap.id)}
                          className="px-2.5 py-1 rounded-lg border n-border n-hover flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" /> Restaurar
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider n-text-muted">
                  Registro de Alterações em Tempo Real
                </div>
                {historyList.length === 0 ? (
                  <div className="p-6 rounded-xl border n-border n-bg-card text-center n-text-muted">
                    Nenhuma alteração registrada ainda.
                  </div>
                ) : (
                  historyList.map((entry) => (
                    <div
                      key={entry.id}
                      className="p-2.5 rounded-xl border n-border n-bg-card flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full mt-1 shrink-0"
                          style={{ backgroundColor: entry.color }}
                        />
                        <div className="min-w-0">
                          <div className="n-text">
                            <span className="font-semibold" style={{ color: entry.color }}>
                              {entry.displayName}
                            </span>{' '}
                            <span className="n-text-muted">{entry.handle}</span> ·{' '}
                            <span className="n-text-sec">{entry.summary}</span>
                          </div>
                          <div className="text-[10.5px] n-text-muted">
                            Página: {entry.pageTitle || 'Sem título'}
                          </div>
                        </div>
                      </div>
                      <span className="text-[10.5px] n-text-muted wx-tabular shrink-0">
                        {new Date(entry.timestamp).toLocaleTimeString('pt-BR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// 4. REAL-TIME NOTIFICATIONS MODAL (WITH QUICK ACCEPT FRIEND & JOIN PROJECT)
export const NotificationsModal: React.FC<{
  notifications: NotificationItem[];
  incomingRequests: FriendRequestView[];
  onMarkAllRead: () => void;
  onRespondFriend: (requestId: string, accept: boolean) => Promise<void>;
  onJoinRoom: (roomId: string) => Promise<void>;
  onClose: () => void;
}> = ({
  notifications,
  incomingRequests,
  onMarkAllRead,
  onRespondFriend,
  onJoinRoom,
  onClose,
}) => {
  return (
    <div
      className="fixed inset-0 z-[90] bg-black/65 backdrop-blur-sm flex items-start justify-center p-3 sm:p-6 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg n-bg-popup border n-border-strong rounded-2xl n-shadow overflow-hidden animate-pop my-auto text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b n-border n-bg-sidebar flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-sm n-text">
            <Bell className="w-4 h-4 n-accent-text" /> Notificações & Convites
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onMarkAllRead}
              className="text-[11px] n-accent-text hover:underline"
            >
              Marcar lidas
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar notificações"
              className="p-1 rounded-lg n-hover n-text-sec"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 max-h-[72vh] overflow-y-auto space-y-2.5">
          {incomingRequests.map((req) => (
            <div
              key={req.id}
              className="p-3 rounded-xl border n-accent-border n-bg-card flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <UserAvatar
                  name={req.user.displayName}
                  avatar={req.user.avatar}
                  shape={req.user.avatarShape}
                  adjust={req.user.avatarAdjust}
                  color={req.user.color}
                  size={30}
                />
                <div className="min-w-0">
                  <div className="font-semibold n-text truncate">
                    Convite de amizade: {req.user.displayName}
                  </div>
                  <div className="text-[10.5px] n-text-muted">
                    {req.user.handle} · {req.user.id}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onRespondFriend(req.id, true)}
                  className="px-2.5 py-1 rounded-lg bg-emerald-500 text-neutral-950 font-semibold flex items-center gap-1"
                >
                  <Check className="w-3 h-3" /> Aceitar
                </button>
                <button
                  type="button"
                  onClick={() => onRespondFriend(req.id, false)}
                  className="px-2 py-1 rounded-lg border n-border text-rose-400"
                >
                  Recusar
                </button>
              </div>
            </div>
          ))}

          {notifications.length === 0 && incomingRequests.length === 0 ? (
            <div className="py-8 text-center n-text-muted">Nenhuma notificação recente.</div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                className={`p-3 rounded-xl border n-bg-card flex items-start justify-between gap-2 ${
                  n.read ? 'n-border opacity-75' : 'n-border-strong'
                }`}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold n-text flex items-center gap-1.5">
                    {!n.read && <span className="w-1.5 h-1.5 rounded-full bg-blue-400 shrink-0" />}
                    {n.title}
                  </div>
                  <p className="n-text-sec">{n.body}</p>
                  <div className="text-[10px] n-text-muted">{formatTimeAgo(n.createdAt)}</div>
                </div>
                {n.type === 'project_invite' && n.roomId && (
                  <button
                    type="button"
                    onClick={() => onJoinRoom(n.roomId!)}
                    className="px-2.5 py-1 rounded-lg n-accent-bg text-neutral-950 font-semibold shrink-0"
                  >
                    Entrar Ao Vivo
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
