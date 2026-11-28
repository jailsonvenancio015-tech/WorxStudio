import React, { useState } from 'react';
import { Eye, EyeOff, Lock, Sparkles, UserPlus, LogIn, WifiOff, ArrowRight } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { USER_CURSOR_PALETTE, normalizeHandle } from '../lib/domain';
import type { PublicUserProfile } from '../lib/domain';
import type { SessionPayload } from '../lib/types';
import { UserAvatar } from './UserAvatar';

interface AuthScreenProps {
  savedAccounts: PublicUserProfile[];
  onAuthenticated: (payload: SessionPayload) => void;
  onContinueOffline: () => void;
  allowClose?: boolean;
  importOfflineWorkspace?: boolean;
  onClose?: () => void;
  initialMode?: 'login' | 'register';
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  savedAccounts,
  onAuthenticated,
  onContinueOffline,
  allowClose = false,
  importOfflineWorkspace = false,
  onClose,
  initialMode = 'login',
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [identifier, setIdentifier] = useState('');
  const [handleInput, setHandleInput] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [color, setColor] = useState<string>(USER_CURSOR_PALETTE[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalizedPreview = handleInput.trim() ? normalizeHandle(handleInput) : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await apiFetch<SessionPayload>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier, password }),
        });
        onAuthenticated(res);
      } else {
        const currentSnap = importOfflineWorkspace
          ? (window as any).WorxCloudBridge?.getWorkspaceSnapshot?.() || null
          : null;
        const res = await apiFetch<SessionPayload>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            handle: handleInput,
            displayName: displayName.trim() || undefined,
            password,
            color,
            initialWorkspace: currentSnap,
          }),
        });
        onAuthenticated(res);
      }
    } catch (err: any) {
      setError(err?.message || 'Não foi possível concluir.');
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickSwitch(userId: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<SessionPayload>('/api/auth/switch', {
        method: 'POST',
        body: JSON.stringify({ userId }),
      });
      onAuthenticated(res);
    } catch (err: any) {
      setError(err?.message || 'Erro ao entrar na conta salva.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 overflow-y-auto"
      style={{
        backgroundColor: allowClose ? 'rgba(0,0,0,0.68)' : 'var(--bg-main)',
        backdropFilter: 'blur(12px)',
      }}
    >
      <div className="w-full max-w-[440px] n-bg-card border n-border-strong rounded-2xl p-6 sm:p-7 n-shadow animate-pop my-auto">
        <div className="flex items-start justify-between gap-3 mb-5">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <div className="w-7 h-7 rounded-lg n-accent-bg text-neutral-950 font-bold text-xs flex items-center justify-center">
                W
              </div>
              <span className="text-sm font-semibold tracking-tight n-text">WorxStudios</span>
            </div>
            <h1
              className="text-2xl tracking-tight n-text"
              style={{ fontFamily: 'var(--font-display)', fontWeight: 600 }}
            >
              {mode === 'login' ? 'Entrar na sua conta' : 'Criar conta no estúdio'}
            </h1>
            <p className="text-xs n-text-sec mt-1">
              {mode === 'login'
                ? 'Sincronize suas páginas, perfil, amigos e sessões colaborativas ao vivo.'
                : 'Seu @ será permanente e você ganhará um ID único para colaborar em tempo real.'}
            </p>
          </div>
          {allowClose && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg n-hover n-text-sec text-xs"
              aria-label="Fechar"
            >
              ✕
            </button>
          )}
        </div>

        {/* Saved accounts quick switcher if present */}
        {savedAccounts.length > 0 && (
          <div className="mb-5">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider n-text-muted mb-2">
              Contas conectadas ({savedAccounts.length}/5)
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {savedAccounts.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  disabled={busy}
                  onClick={() => handleQuickSwitch(acc.id)}
                  className="w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl border n-border n-hover text-left transition"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      name={acc.displayName}
                      avatar={acc.avatar}
                      shape={acc.avatarShape}
                      adjust={acc.avatarAdjust}
                      color={acc.color}
                      size={30}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold n-text truncate">{acc.displayName}</div>
                      <div className="text-[11px] n-text-muted truncate wx-tabular">
                        {acc.handle} · {acc.id}
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 n-accent-text shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Mode Switcher */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl border n-border n-bg-sidebar mb-4 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`py-1.5 rounded-lg font-medium flex items-center justify-center gap-1.5 transition ${
              mode === 'login' ? 'n-active n-text font-semibold' : 'n-text-sec'
            }`}
          >
            <LogIn className="w-3.5 h-3.5" /> Entrar
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
            }}
            className={`py-1.5 rounded-lg font-medium flex items-center justify-center gap-1.5 transition ${
              mode === 'register' ? 'n-active n-text font-semibold' : 'n-text-sec'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" /> Criar Conta
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          {mode === 'login' ? (
            <div>
              <label className="block text-[11px] font-medium n-text-sec mb-1" htmlFor="auth-identifier">
                @usuário ou ID único
              </label>
              <input
                id="auth-identifier"
                type="text"
                required
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="@seuusuario ou WX-XXXXXX"
                className="w-full px-3 py-2 rounded-xl border n-border n-bg-main n-text outline-none focus:n-accent-border"
              />
            </div>
          ) : (
            <>
              <div>
                <label className="block text-[11px] font-medium n-text-sec mb-1" htmlFor="auth-handle">
                  @ exclusivo (permanente após criar)
                </label>
                <div className="relative">
                  <input
                    id="auth-handle"
                    type="text"
                    required
                    value={handleInput}
                    onChange={(e) => setHandleInput(e.target.value)}
                    placeholder="@nomeunico"
                    className="w-full px-3 py-2 rounded-xl border n-border n-bg-main n-text outline-none focus:n-accent-border pr-8"
                  />
                  <Lock className="w-3.5 h-3.5 n-text-muted absolute right-2.5 top-2.5" aria-hidden="true" />
                </div>
                {normalizedPreview && (
                  <div
                    className={`mt-1 text-[10.5px] ${
                      normalizedPreview.ok ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {normalizedPreview.ok
                      ? `Será criado como ${normalizedPreview.handle} (não poderá ser alterado depois)`
                      : normalizedPreview.error}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium n-text-sec mb-1" htmlFor="auth-displayname">
                  Nome de exibição
                </label>
                <input
                  id="auth-displayname"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Como você aparecerá no app e nos cursores"
                  className="w-full px-3 py-2 rounded-xl border n-border n-bg-main n-text outline-none focus:n-accent-border"
                />
              </div>

              <div>
                <span className="block text-[11px] font-medium n-text-sec mb-1.5">
                  Cor do seu perfil & cursor ao vivo
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {USER_CURSOR_PALETTE.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      aria-label={`Cor ${c}`}
                      className={`w-6 h-6 rounded-full border transition ${
                        color === c ? 'ring-2 ring-offset-1 ring-white scale-110' : 'opacity-80 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c, borderColor: 'rgba(255,255,255,0.2)' }}
                    />
                  ))}
                </div>
              </div>
            </>
          )}

          <div>
            <label className="block text-[11px] font-medium n-text-sec mb-1" htmlFor="auth-password">
              {mode === 'register' ? 'Senha única (mín. 6 caracteres)' : 'Senha'}
            </label>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••"
                className="w-full px-3 py-2 rounded-xl border n-border n-bg-main n-text outline-none focus:n-accent-border pr-9"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                className="absolute right-2 top-2 p-1 rounded n-text-muted n-hover"
              >
                {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {error && (
            <div className="px-3 py-2 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 text-[11.5px]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-xl n-accent-bg text-neutral-950 font-semibold text-xs flex items-center justify-center gap-1.5 hover:opacity-95 transition disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {busy
              ? 'Processando...'
              : mode === 'login'
              ? 'Entrar no WorxStudios'
              : 'Criar Conta e Entrar'}
          </button>
        </form>

        {!allowClose && (
          <div className="mt-4 pt-3 border-t n-border flex items-center justify-between gap-2 text-[11px] n-text-muted">
            <span className="truncate">Tudo salvo na conta e localmente offline.</span>
            <button
              type="button"
              onClick={onContinueOffline}
              className="px-2.5 py-1 rounded-lg border n-border n-hover n-text-sec flex items-center gap-1 shrink-0"
            >
              <WifiOff className="w-3 h-3" /> Modo Offline
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
