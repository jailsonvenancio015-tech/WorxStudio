import React, { useState } from 'react';
import {
  X,
  Users,
  Shield,
  Bell,
  Search,
  Star,
  UserPlus,
  UserMinus,
  Check,
  KeyRound,
  LogOut,
  Trash2,
  Sliders,
  Plus,
  RefreshCw,
  ArrowRightLeft,
  Copy,
  Wifi,
  WifiOff,
  ExternalLink,
  Shapes,
  Bot,
  Palette,
  Image as ImageIcon,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { MAX_SAVED_ACCOUNTS, USER_CURSOR_PALETTE } from '../lib/domain';
import type { PublicUserProfile } from '../lib/domain';
import type { FriendProfile, FriendRequestView, SessionPayload, SessionUser } from '../lib/types';
import { UserAvatar } from './UserAvatar';

interface SettingsAndFriendsModalProps {
  initialTab?: 'accounts' | 'friends' | 'sync' | 'studio';
  currentUser: SessionUser | null;
  savedAccounts: PublicUserProfile[];
  friends: FriendProfile[];
  incomingRequests: FriendRequestView[];
  outgoingRequests: FriendRequestView[];
  isOnline: boolean;
  hasPendingSync: boolean;
  onSessionUpdate: (payload: SessionPayload) => void;
  onRefreshSession: () => Promise<void>;
  onOpenAddAccount: () => void;
  onOpenProfile: (identifier: string) => void;
  onInviteToProject: (targetIdentifier: string) => void;
  onSyncNow: () => Promise<void>;
  onClose: () => void;
  showToast: (msg: string) => void;
}

export const SettingsAndFriendsModal: React.FC<SettingsAndFriendsModalProps> = ({
  initialTab = 'accounts',
  currentUser,
  savedAccounts,
  friends,
  incomingRequests,
  outgoingRequests,
  isOnline,
  hasPendingSync,
  onSessionUpdate,
  onRefreshSession,
  onOpenAddAccount,
  onOpenProfile,
  onInviteToProject,
  onSyncNow,
  onClose,
  showToast,
}) => {
  const [tab, setTab] = useState<'accounts' | 'friends' | 'sync' | 'studio'>(initialTab);

  // Account action state
  const [pwdTargetId, setPwdTargetId] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deletePassword, setDeletePassword] = useState('');

  const [customTarget, setCustomTarget] = useState<PublicUserProfile | null>(null);
  const [customName, setCustomName] = useState('');
  const [customBio, setCustomBio] = useState('');
  const [customColor, setCustomColor] = useState('#60A5FA');
  const [customTheme, setCustomTheme] = useState('dark');

  // Friends search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PublicUserProfile[]>([]);
  const [searching, setSearching] = useState(false);

  const [pushPerm, setPushPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  async function handleSwitchAccount(userId: string) {
    try {
      const payload = await apiFetch<SessionPayload>('/api/auth/switch', {
        method: 'POST',
        body: JSON.stringify({ userId }),
      });
      onSessionUpdate(payload);
      showToast(`Conta alterada para ${payload.user?.displayName || ''}`);
    } catch (err: any) {
      showToast(err?.message || 'Erro ao trocar de conta.');
    }
  }

  async function handleLogoutAccount(userId: string) {
    try {
      const payload = await apiFetch<SessionPayload>('/api/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ userId }),
      });
      onSessionUpdate(payload);
      showToast('Conta desconectada deste dispositivo.');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao sair da conta.');
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (!pwdTargetId) return;
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          targetUserId: pwdTargetId,
          currentPassword,
          newPassword,
        }),
      });
      setPwdTargetId(null);
      setCurrentPassword('');
      setNewPassword('');
      showToast('Senha alterada com sucesso!');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao alterar senha.');
    }
  }

  async function handleDeleteAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!deleteTargetId) return;
    try {
      const payload = await apiFetch<SessionPayload>('/api/auth/account', {
        method: 'DELETE',
        body: JSON.stringify({
          targetUserId: deleteTargetId,
          password: deletePassword,
        }),
      });
      setDeleteTargetId(null);
      setDeletePassword('');
      onSessionUpdate(payload);
      showToast('Conta apagada permanentemente.');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao apagar conta.');
    }
  }

  async function handleSaveCustomization(e: React.FormEvent) {
    e.preventDefault();
    if (!customTarget) return;
    try {
      await apiFetch('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          targetUserId: customTarget.id,
          displayName: customName,
          bio: customBio,
          color: customColor,
          themePreference: customTheme,
        }),
      });
      if (currentUser && customTarget.id === currentUser.id) {
        (window as any).WorxCloudBridge?.setTheme?.(customTheme);
      }
      setCustomTarget(null);
      await onRefreshSession();
      showToast('Personalização da conta salva!');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao personalizar conta.');
    }
  }

  async function handleSearchUsers(e?: React.FormEvent) {
    e?.preventDefault();
    setSearching(true);
    try {
      const res = await apiFetch<{ users: PublicUserProfile[] }>(
        `/api/users/search?q=${encodeURIComponent(searchQuery)}`
      );
      setSearchResults(res.users.filter((u) => u.id !== currentUser?.id));
    } catch (err: any) {
      showToast(err?.message || 'Erro na busca.');
    } finally {
      setSearching(false);
    }
  }

  async function handleSendFriendRequest(identifier: string) {
    try {
      const res = await apiFetch<{ status: string }>('/api/friends/request', {
        method: 'POST',
        body: JSON.stringify({ targetIdentifier: identifier }),
      });
      await onRefreshSession();
      showToast(res.status === 'accepted' ? 'Amizade confirmada!' : 'Convite de amizade enviado!');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao enviar convite.');
    }
  }

  async function handleRespondRequest(requestId: string, accept: boolean) {
    try {
      await apiFetch('/api/friends/respond', {
        method: 'POST',
        body: JSON.stringify({ requestId, accept }),
      });
      await onRefreshSession();
      showToast(accept ? 'Amigo adicionado!' : 'Solicitação recusada.');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao responder solicitação.');
    }
  }

  async function handleToggleFavorite(friendId: string) {
    try {
      await apiFetch('/api/friends/favorite', {
        method: 'POST',
        body: JSON.stringify({ friendId }),
      });
      await onRefreshSession();
    } catch (err: any) {
      showToast(err?.message || 'Erro ao favoritar amigo.');
    }
  }

  async function handleRemoveFriend(friendId: string) {
    try {
      await apiFetch(`/api/friends/${encodeURIComponent(friendId)}`, { method: 'DELETE' });
      await onRefreshSession();
      showToast('Amizade removida.');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao remover amigo.');
    }
  }

  async function requestPushNotifications() {
    if (typeof Notification === 'undefined') {
      showToast('Este navegador não suporta notificações push.');
      return;
    }
    const perm = await Notification.requestPermission();
    setPushPerm(perm);
    showToast(perm === 'granted' ? 'Notificações Push ativadas!' : 'Permissão negada.');
  }

  const sortedFriends = [...friends].sort((a, b) => Number(b.favorite) - Number(a.favorite));

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/65 backdrop-blur-sm flex items-start justify-center p-3 sm:p-6 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl n-bg-popup border n-border-strong rounded-2xl n-shadow overflow-hidden animate-pop my-auto text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b n-border n-bg-sidebar flex items-center justify-between gap-3">
          <div>
            <h2
              className="text-base font-semibold n-text"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Configurações de Conta, Amizades & Sincronização
            </h2>
            <p className="text-[11px] n-text-muted">
              Gerencie até {MAX_SAVED_ACCOUNTS} contas, amizades por ID e sincronização em tempo real.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar configurações"
            className="p-1.5 rounded-lg n-hover n-text-sec"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-2.5 border-b n-border flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setTab('accounts')}
            className={`px-3 py-2 border-b-2 font-medium flex items-center gap-1.5 transition whitespace-nowrap ${
              tab === 'accounts'
                ? 'n-accent-border n-text font-semibold'
                : 'border-transparent n-text-sec n-hover'
            }`}
          >
            <Shield className="w-3.5 h-3.5" /> Contas ({savedAccounts.length}/{MAX_SAVED_ACCOUNTS})
          </button>
          <button
            type="button"
            onClick={() => setTab('friends')}
            className={`px-3 py-2 border-b-2 font-medium flex items-center gap-1.5 transition whitespace-nowrap ${
              tab === 'friends'
                ? 'n-accent-border n-text font-semibold'
                : 'border-transparent n-text-sec n-hover'
            }`}
          >
            <Users className="w-3.5 h-3.5" /> Amizades ({friends.length})
            {incomingRequests.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] wx-tabular">
                {incomingRequests.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('sync')}
            className={`px-3 py-2 border-b-2 font-medium flex items-center gap-1.5 transition whitespace-nowrap ${
              tab === 'sync'
                ? 'n-accent-border n-text font-semibold'
                : 'border-transparent n-text-sec n-hover'
            }`}
          >
            <Bell className="w-3.5 h-3.5" /> Notificações & Offline
          </button>
          <button
            type="button"
            onClick={() => setTab('studio')}
            className={`px-3 py-2 border-b-2 font-medium flex items-center gap-1.5 transition whitespace-nowrap ${
              tab === 'studio'
                ? 'n-accent-border n-text font-semibold'
                : 'border-transparent n-text-sec n-hover'
            }`}
          >
            <Shapes className="w-3.5 h-3.5 text-purple-400" /> Estúdio & Assistente
          </button>
        </div>

        <div className="p-5 max-h-[75vh] overflow-y-auto space-y-4">
          {tab === 'accounts' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="n-text-sec">
                  Slots em uso:{' '}
                  <strong className="n-text wx-tabular">
                    {savedAccounts.length} / {MAX_SAVED_ACCOUNTS}
                  </strong>
                </div>
                <div className="flex items-center gap-2">
                  {savedAccounts.length < MAX_SAVED_ACCOUNTS && (
                    <button
                      type="button"
                      onClick={onOpenAddAccount}
                      className="px-3 py-1.5 rounded-xl n-accent-bg text-neutral-950 font-semibold flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" /> Adicionar Conta
                    </button>
                  )}
                  {savedAccounts.length > 1 && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await apiFetch<SessionPayload>('/api/auth/logout-all', {
                          method: 'POST',
                        });
                        onSessionUpdate(res);
                      }}
                      className="px-3 py-1.5 rounded-xl border n-border n-hover text-rose-400"
                    >
                      Sair de Todas
                    </button>
                  )}
                </div>
              </div>

              {savedAccounts.length === 0 ? (
                <div className="p-6 rounded-2xl border n-border n-bg-card text-center space-y-2">
                  <div className="n-text-sec">Você está usando no modo offline local.</div>
                  <button
                    type="button"
                    onClick={onOpenAddAccount}
                    className="px-4 py-2 rounded-xl n-accent-bg text-neutral-950 font-semibold"
                  >
                    Entrar ou Criar Conta
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {savedAccounts.map((acc) => {
                    const isActive = currentUser?.id === acc.id;
                    return (
                      <div
                        key={acc.id}
                        className={`p-3.5 rounded-2xl border transition space-y-3 ${
                          isActive ? 'n-accent-border n-bg-card' : 'n-border n-bg-card/60'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <UserAvatar
                              name={acc.displayName}
                              avatar={acc.avatar}
                              shape={acc.avatarShape}
                              adjust={acc.avatarAdjust}
                              color={acc.color}
                              size={40}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-sm n-text truncate">
                                  {acc.displayName}
                                </span>
                                {isActive && (
                                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 text-[10px] font-semibold">
                                    Ativa
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] n-text-muted flex items-center gap-2 wx-tabular">
                                <span>{acc.handle}</span>
                                <span>·</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard?.writeText(acc.id);
                                    showToast(`ID ${acc.id} copiado!`);
                                  }}
                                  className="inline-flex items-center gap-1 hover:underline"
                                >
                                  {acc.id} <Copy className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {!isActive && (
                              <button
                                type="button"
                                onClick={() => handleSwitchAccount(acc.id)}
                                className="px-2.5 py-1 rounded-lg n-accent-bg text-neutral-950 font-semibold flex items-center gap-1"
                              >
                                <ArrowRightLeft className="w-3 h-3" /> Trocar
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setCustomTarget(acc);
                                setCustomName(acc.displayName);
                                setCustomBio(acc.bio);
                                setCustomColor(acc.color);
                                setCustomTheme(acc.themePreference || 'dark');
                              }}
                              className="px-2.5 py-1 rounded-lg border n-border n-hover flex items-center gap-1"
                            >
                              <Sliders className="w-3 h-3" /> Personalizar
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPwdTargetId(pwdTargetId === acc.id ? null : acc.id);
                                setDeleteTargetId(null);
                              }}
                              className="px-2.5 py-1 rounded-lg border n-border n-hover flex items-center gap-1"
                            >
                              <KeyRound className="w-3 h-3" /> Senha
                            </button>
                            <button
                              type="button"
                              onClick={() => handleLogoutAccount(acc.id)}
                              className="px-2.5 py-1 rounded-lg border n-border n-hover flex items-center gap-1"
                            >
                              <LogOut className="w-3 h-3" /> Sair
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteTargetId(deleteTargetId === acc.id ? null : acc.id);
                                setPwdTargetId(null);
                              }}
                              className="px-2.5 py-1 rounded-lg border border-rose-500/30 text-rose-400 n-hover flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" /> Apagar
                            </button>
                          </div>
                        </div>

                        {/* Inline Customize Account */}
                        {customTarget?.id === acc.id && (
                          <form
                            onSubmit={handleSaveCustomization}
                            className="p-3 rounded-xl border n-border n-bg-sidebar space-y-2.5"
                          >
                            <div className="font-semibold">Personalizar {acc.handle}</div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="text"
                                required
                                value={customName}
                                onChange={(e) => setCustomName(e.target.value)}
                                placeholder="Nome"
                                className="px-2.5 py-1.5 rounded-lg border n-border n-bg-main outline-none"
                              />
                              <select
                                value={customTheme}
                                onChange={(e) => setCustomTheme(e.target.value)}
                                className="px-2.5 py-1.5 rounded-lg border n-border n-bg-main outline-none"
                              >
                                <option value="dark">Tema: Escuro Obsidiana</option>
                                <option value="light">Tema: Claro Papel</option>
                                <option value="sepia">Tema: Sépia Editorial</option>
                                <option value="jade">Tema: Jade Esmeralda</option>
                                <option value="ruby">Tema: Rubi Carmesim</option>
                                <option value="indigo">Tema: Meia-Noite Índigo</option>
                                <option value="nord">Tema: Nord Ártico</option>
                              </select>
                            </div>
                            <input
                              type="text"
                              value={customBio}
                              onChange={(e) => setCustomBio(e.target.value)}
                              placeholder="Biografia curta"
                              className="w-full px-2.5 py-1.5 rounded-lg border n-border n-bg-main outline-none"
                            />
                            <div className="flex items-center justify-between flex-wrap gap-2">
                              <div className="flex items-center gap-1.5">
                                {USER_CURSOR_PALETTE.map((c) => (
                                  <button
                                    key={c}
                                    type="button"
                                    onClick={() => setCustomColor(c)}
                                    className={`w-5 h-5 rounded-full ${
                                      customColor === c ? 'ring-2 ring-white scale-110' : 'opacity-75'
                                    }`}
                                    style={{ backgroundColor: c }}
                                  />
                                ))}
                              </div>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setCustomTarget(null)}
                                  className="px-2.5 py-1 rounded-lg border n-border"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="submit"
                                  className="px-3 py-1 rounded-lg n-accent-bg text-neutral-950 font-semibold"
                                >
                                  Salvar
                                </button>
                              </div>
                            </div>
                          </form>
                        )}

                        {/* Inline Change Password */}
                        {pwdTargetId === acc.id && (
                          <form
                            onSubmit={handleChangePassword}
                            className="p-3 rounded-xl border n-border n-bg-sidebar space-y-2"
                          >
                            <div className="font-semibold">Trocar senha de {acc.handle}</div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="password"
                                required
                                value={currentPassword}
                                onChange={(e) => setCurrentPassword(e.target.value)}
                                placeholder="Senha atual"
                                className="px-2.5 py-1.5 rounded-lg border n-border n-bg-main outline-none"
                              />
                              <input
                                type="password"
                                required
                                minLength={6}
                                value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)}
                                placeholder="Nova senha única"
                                className="px-2.5 py-1.5 rounded-lg border n-border n-bg-main outline-none"
                              />
                            </div>
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setPwdTargetId(null)}
                                className="px-2.5 py-1 rounded-lg border n-border"
                              >
                                Cancelar
                              </button>
                              <button
                                type="submit"
                                className="px-3 py-1 rounded-lg n-accent-bg text-neutral-950 font-semibold"
                              >
                                Atualizar Senha
                              </button>
                            </div>
                          </form>
                        )}

                        {/* Inline Delete Account */}
                        {deleteTargetId === acc.id && (
                          <form
                            onSubmit={handleDeleteAccount}
                            className="p-3 rounded-xl border border-rose-500/35 bg-rose-500/10 space-y-2"
                          >
                            <div className="font-semibold text-rose-300">
                              Apagar permanentemente {acc.handle}? Todos os dados e páginas dessa conta serão excluídos.
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="password"
                                required
                                value={deletePassword}
                                onChange={(e) => setDeletePassword(e.target.value)}
                                placeholder="Digite a senha para confirmar"
                                className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg border border-rose-500/40 n-bg-main outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setDeleteTargetId(null)}
                                className="px-2.5 py-1 rounded-lg border n-border"
                              >
                                Cancelar
                              </button>
                              <button
                                type="submit"
                                className="px-3 py-1 rounded-lg bg-rose-500 text-white font-semibold"
                              >
                                Confirmar Exclusão
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {tab === 'friends' && (
            <>
              {!currentUser ? (
                <div className="p-6 rounded-2xl border n-border n-bg-card text-center n-text-sec">
                  Entre em uma conta para encontrar amigos pelo ID único e colaborar ao vivo.
                </div>
              ) : (
                <>
                  {/* Find Friend by Unique ID or @ */}
                  <form onSubmit={handleSearchUsers} className="flex gap-2">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 n-text-muted absolute left-3 top-2.5" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Buscar amigo por ID único (WX-...), @usuário ou nome..."
                        className="w-full pl-8 pr-3 py-2 rounded-xl border n-border n-bg-card outline-none focus:n-accent-border"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={searching}
                      className="px-4 py-2 rounded-xl n-accent-bg text-neutral-950 font-semibold shrink-0"
                    >
                      {searching ? 'Buscando...' : 'Buscar'}
                    </button>
                  </form>

                  {/* Search Results */}
                  {searchResults.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wider n-text-muted">
                        Resultados da Busca
                      </div>
                      {searchResults.map((u) => {
                        const alreadyFriend = friends.some((f) => f.id === u.id);
                        const pendingOut = outgoingRequests.some((r) => r.user.id === u.id);
                        return (
                          <div
                            key={u.id}
                            className="flex items-center justify-between gap-2 p-2.5 rounded-xl border n-border n-bg-card"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <UserAvatar
                                name={u.displayName}
                                avatar={u.avatar}
                                shape={u.avatarShape}
                                adjust={u.avatarAdjust}
                                color={u.color}
                                size={32}
                              />
                              <div className="min-w-0">
                                <div className="font-semibold n-text truncate">{u.displayName}</div>
                                <div className="text-[11px] n-text-muted wx-tabular">
                                  {u.handle} · {u.id}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onOpenProfile(u.id)}
                                className="px-2.5 py-1 rounded-lg border n-border n-hover"
                              >
                                Perfil
                              </button>
                              {!alreadyFriend && !pendingOut && (
                                <button
                                  type="button"
                                  onClick={() => handleSendFriendRequest(u.id)}
                                  className="px-2.5 py-1 rounded-lg n-accent-bg text-neutral-950 font-semibold flex items-center gap-1"
                                >
                                  <UserPlus className="w-3 h-3" /> Adicionar
                                </button>
                              )}
                              {pendingOut && <span className="text-[11px] n-text-muted">Pendente</span>}
                              {alreadyFriend && (
                                <span className="text-[11px] text-emerald-400 font-medium">Amigo ✓</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Incoming Requests */}
                  {incomingRequests.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wider n-text-muted">
                        Solicitações Recebidas ({incomingRequests.length})
                      </div>
                      {incomingRequests.map((req) => (
                        <div
                          key={req.id}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-xl border n-accent-border n-bg-card"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserAvatar
                              name={req.user.displayName}
                              avatar={req.user.avatar}
                              shape={req.user.avatarShape}
                              adjust={req.user.avatarAdjust}
                              color={req.user.color}
                              size={32}
                            />
                            <div className="min-w-0">
                              <div className="font-semibold n-text truncate">{req.user.displayName}</div>
                              <div className="text-[11px] n-text-muted wx-tabular">
                                {req.user.handle} · {req.user.id}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleRespondRequest(req.id, true)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-500 text-neutral-950 font-semibold flex items-center gap-1"
                            >
                              <Check className="w-3 h-3" /> Aceitar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRespondRequest(req.id, false)}
                              className="px-2.5 py-1 rounded-lg border n-border n-hover text-rose-400"
                            >
                              Recusar
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Saved Friends List */}
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider n-text-muted">
                      Amigos Salvos ({sortedFriends.length})
                    </div>
                    {sortedFriends.length === 0 ? (
                      <div className="p-5 rounded-xl border n-border n-bg-card text-center n-text-muted">
                        Nenhum amigo adicionado ainda. Busque pelo ID único ou @ acima.
                      </div>
                    ) : (
                      sortedFriends.map((friend) => (
                        <div
                          key={friend.id}
                          className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border n-border n-bg-card"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserAvatar
                              name={friend.displayName}
                              avatar={friend.avatar}
                              shape={friend.avatarShape}
                              adjust={friend.avatarAdjust}
                              color={friend.color}
                              size={34}
                            />
                            <div className="min-w-0">
                              <div className="font-semibold n-text truncate flex items-center gap-1.5">
                                {friend.displayName}
                                {friend.favorite && (
                                  <Star className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" />
                                )}
                              </div>
                              <div className="text-[11px] n-text-muted wx-tabular">
                                {friend.handle} · {friend.id}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleToggleFavorite(friend.id)}
                              title={friend.favorite ? 'Remover dos favoritos' : 'Favoritar amigo'}
                              className={`p-1.5 rounded-lg border n-border n-hover ${
                                friend.favorite ? 'text-amber-400' : 'n-text-muted'
                              }`}
                            >
                              <Star className={`w-3.5 h-3.5 ${friend.favorite ? 'fill-amber-400' : ''}`} />
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenProfile(friend.id)}
                              className="px-2.5 py-1 rounded-lg border n-border n-hover"
                            >
                              Perfil
                            </button>
                            <button
                              type="button"
                              onClick={() => onInviteToProject(friend.id)}
                              className="px-2.5 py-1 rounded-lg n-accent-bg text-neutral-950 font-semibold"
                            >
                              Convidar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveFriend(friend.id)}
                              title="Remover amizade"
                              className="p-1.5 rounded-lg border n-border n-hover text-rose-400"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}
            </>
          )}

          {tab === 'sync' && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-2xl border n-border n-bg-card flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  {isOnline ? (
                    <Wifi className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <WifiOff className="w-4 h-4 text-amber-400" />
                  )}
                  <div>
                    <div className="font-semibold n-text">
                      {isOnline ? 'Conectado em Tempo Real' : 'Modo Offline Ativo'}
                    </div>
                    <div className="text-[11px] n-text-muted">
                      {hasPendingSync
                        ? 'Há alterações offline aguardando sincronização.'
                        : 'Todas as páginas e alterações estão sincronizadas.'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onSyncNow}
                  className="px-3 py-1.5 rounded-xl border n-border n-hover flex items-center gap-1.5 font-medium"
                >
                  <RefreshCw className="w-3.5 h-3.5 n-accent-text" /> Sincronizar Agora
                </button>
              </div>

              <div className="p-3.5 rounded-2xl border n-border n-bg-card flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold n-text">Notificações Push no Navegador</div>
                  <div className="text-[11px] n-text-muted">
                    Receba avisos instantâneos de convites de projeto, pedidos de amizade e menções.
                  </div>
                </div>
                {pushPerm === 'granted' ? (
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-400 font-semibold">
                    Ativadas ✓
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={requestPushNotifications}
                    className="px-3 py-1.5 rounded-xl n-accent-bg text-neutral-950 font-semibold"
                  >
                    Ativar Push
                  </button>
                )}
              </div>

              <div className="p-3.5 rounded-2xl border n-border n-bg-card flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold n-text">Preferências do Editor & Temas WorxStudios</div>
                  <div className="text-[11px] n-text-muted">
                    Abra o customizador completo de temas, fontes, PWA e backup .worx.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    (window as any).openThemeCustomizerModal?.();
                  }}
                  className="px-3 py-1.5 rounded-xl border n-border n-hover flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Abrir Temas
                </button>
              </div>
            </div>
          )}
          {tab === 'studio' && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-2xl border n-border n-bg-card flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-purple-500/15 text-purple-400 flex items-center justify-center shrink-0">
                    <Shapes className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold n-text">Estúdio de Ícones (SVG)</div>
                    <div className="text-[11px] n-text-muted">
                      Personalize ícones vetoriais, cores, tamanho, traço e molduras da página ou blocos.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    (window as any).openIconSymbolVaultModal?.();
                  }}
                  className="px-3.5 py-1.5 rounded-xl n-accent-bg text-neutral-950 font-semibold flex items-center gap-1.5 shrink-0"
                >
                  <Shapes className="w-3.5 h-3.5" /> Abrir Estúdio de Ícones
                </button>
              </div>

              <div className="p-3.5 rounded-2xl border n-border n-bg-card flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                    <Bot className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold n-text">Assistente & Plugins (Studio)</div>
                    <div className="text-[11px] n-text-muted">
                      Gerencie plugins em janelas flutuantes, lembretes, cronômetro e ações rápidas.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    (window as any).toggleAssistantHub?.(true);
                  }}
                  className="px-3.5 py-1.5 rounded-xl n-accent-bg text-neutral-950 font-semibold flex items-center gap-1.5 shrink-0"
                >
                  <Bot className="w-3.5 h-3.5" /> Abrir Assistente & Plugins
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl border n-border n-bg-card flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Palette className="w-4 h-4 n-accent-text shrink-0" />
                    <div className="min-w-0">
                      <div className="font-semibold n-text truncate">Temas & Aparência</div>
                      <div className="text-[11px] n-text-muted truncate">Cores, fontes e cantos.</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      (window as any).openThemeCustomizerModal?.();
                    }}
                    className="px-2.5 py-1 rounded-lg border n-border n-hover shrink-0"
                  >
                    Abrir
                  </button>
                </div>

                <div className="p-3.5 rounded-2xl border n-border n-bg-card flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ImageIcon className="w-4 h-4 text-amber-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-semibold n-text truncate">Estúdio de Capas</div>
                      <div className="text-[11px] n-text-muted truncate">Capas e degradês de página.</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      (window as any).openCoverGallery?.();
                    }}
                    className="px-2.5 py-1 rounded-lg border n-border n-hover shrink-0"
                  >
                    Abrir
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
