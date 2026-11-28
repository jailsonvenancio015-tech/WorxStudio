import React, { useEffect, useState } from 'react';
import {
  X,
  Lock,
  Copy,
  Check,
  Edit3,
  Heart,
  MessageCircle,
  BarChart2,
  FileText,
  Upload,
  Trash2,
  Download,
  UserPlus,
  Plus,
  SlidersHorizontal,
  Send,
  Globe,
  User as UserIcon,
  Sparkles,
} from 'lucide-react';
import { apiFetch, formatBytes, formatTimeAgo, readFileAsDataUrl } from '../lib/api';
import {
  USER_CURSOR_PALETTE,
  clampImageAdjust,
  computePollStats,
  generateRandomGradient,
  isSafeGradientCss,
  normalizeAvatarShape,
} from '../lib/domain';
import type {
  AvatarShape,
  GradientStyleType,
  ImageAdjust,
  PublicUserProfile,
} from '../lib/domain';
import type { FriendProfile, HydratedPost, SessionUser } from '../lib/types';
import { UserAvatar, getAvatarShapeStyle } from './UserAvatar';

const PROFILE_COVER_PRESETS = [
  'linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #334155 100%)',
  'linear-gradient(120deg, #1e1b4b 0%, #312e81 50%, #4c1d95 100%)',
  'linear-gradient(120deg, #064e3b 0%, #047857 50%, #0f766e 100%)',
  'linear-gradient(120deg, #4c0519 0%, #9f1239 50%, #be123c 100%)',
  'linear-gradient(120deg, #78350f 0%, #b45309 50%, #d97706 100%)',
];

const AVATAR_SHAPE_OPTIONS: Array<{ id: AvatarShape; label: string }> = [
  { id: 'circle', label: 'Círculo' },
  { id: 'squircle', label: 'Squircle' },
  { id: 'rounded', label: 'Suave' },
  { id: 'hex', label: 'Hexágono' },
];

const GRADIENT_STYLES: Array<{ id: GradientStyleType | 'random'; label: string }> = [
  { id: 'random', label: 'Aleatório' },
  { id: 'linear', label: 'Linear' },
  { id: 'radial', label: 'Radial' },
  { id: 'conic', label: 'Cônico' },
  { id: 'mesh', label: 'Malha' },
  { id: 'aurora', label: 'Aurora' },
];

interface ProfileModalProps {
  currentUser: SessionUser;
  targetIdentifier: string; // userId or @handle
  friends: FriendProfile[];
  liveEvent?: { seq: number; msg: any } | null;
  onClose: () => void;
  onProfileUpdated: (updated: PublicUserProfile) => void;
  onFriendAdded: () => void;
  onOpenProfile: (identifier: string) => void;
  onInviteToProject?: (user: PublicUserProfile) => void;
  showToast: (msg: string) => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  currentUser,
  targetIdentifier,
  friends,
  liveEvent,
  onClose,
  onProfileUpdated,
  onFriendAdded,
  onOpenProfile,
  onInviteToProject,
  showToast,
}) => {
  const [profile, setProfile] = useState<PublicUserProfile | null>(null);
  const [posts, setPosts] = useState<HydratedPost[]>([]);
  const [communityPosts, setCommunityPosts] = useState<HydratedPost[]>([]);
  const [tab, setTab] = useState<'profile' | 'community'>('profile');
  const [feedFilter, setFeedFilter] = useState<'all' | 'text' | 'poll' | 'file'>('all');
  const [friendsCount, setFriendsCount] = useState(0);
  const [isFriend, setIsFriend] = useState(false);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState(false);

  // Edit Profile Drawer State
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [editColor, setEditColor] = useState('#60A5FA');
  const [editAvatar, setEditAvatar] = useState('');
  const [editAvatarShape, setEditAvatarShape] = useState<AvatarShape>('circle');
  const [editAvatarAdj, setEditAvatarAdj] = useState<ImageAdjust>({ zoom: 1, x: 50, y: 50 });
  const [avatarGradStyle, setAvatarGradStyle] = useState<GradientStyleType | 'random'>('random');
  const [editCover, setEditCover] = useState('');
  const [editCoverAdj, setEditCoverAdj] = useState<ImageAdjust>({ zoom: 1, x: 50, y: 50 });
  const [coverGradStyle, setCoverGradStyle] = useState<GradientStyleType | 'random'>('random');
  const [savingProfile, setSavingProfile] = useState(false);

  // Composer State
  const [postType, setPostType] = useState<'text' | 'poll' | 'file'>('text');
  const [postTitle, setPostTitle] = useState('');
  const [postText, setPostText] = useState('');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [attachment, setAttachment] = useState<{
    name: string;
    mimeType: string;
    size: number;
    dataUrl: string;
  } | null>(null);
  const [publishing, setPublishing] = useState(false);

  // Comment Inputs Map
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});

  const isOwner = profile ? profile.id === currentUser.id : false;

  async function loadProfile() {
    setLoading(true);
    try {
      const [profRes, feedRes] = await Promise.all([
        apiFetch<{
          profile: PublicUserProfile;
          posts: HydratedPost[];
          isFriend: boolean;
          friendsCount: number;
        }>(`/api/profile/${encodeURIComponent(targetIdentifier)}`),
        apiFetch<{ posts: HydratedPost[] }>('/api/feed'),
      ]);
      setProfile(profRes.profile);
      setPosts(profRes.posts);
      setIsFriend(profRes.isFriend);
      setFriendsCount(profRes.friendsCount);
      setCommunityPosts(feedRes.posts);

      setEditName(profRes.profile.displayName);
      setEditBio(profRes.profile.bio || '');
      setEditColor(profRes.profile.color || '#60A5FA');
      setEditAvatar(profRes.profile.avatar || '');
      setEditAvatarShape(normalizeAvatarShape(profRes.profile.avatarShape));
      setEditAvatarAdj(clampImageAdjust(profRes.profile.avatarAdjust));
      setEditCover(profRes.profile.cover || PROFILE_COVER_PRESETS[0]);
      setEditCoverAdj(clampImageAdjust(profRes.profile.coverAdjust));
    } catch (err: any) {
      showToast(err?.message || 'Erro ao carregar perfil.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadProfile();
  }, [targetIdentifier]);

  useEffect(() => {
    if (!liveEvent?.msg) return;
    const msg = liveEvent.msg;

    function personalizePost(raw: any): HydratedPost {
      const likes = Array.isArray(raw.likes) ? raw.likes : [];
      const pollOptions = Array.isArray(raw.pollOptions) ? raw.pollOptions : undefined;
      return {
        ...raw,
        likeCount: typeof raw.likeCount === 'number' ? raw.likeCount : likes.length,
        likedByViewer: likes.includes(currentUser.id),
        pollStats:
          raw.type === 'poll' && pollOptions
            ? computePollStats(pollOptions, currentUser.id)
            : null,
      };
    }

    if (msg.type === 'profile:updated' && msg.profile) {
      const updated = msg.profile as PublicUserProfile;
      setProfile((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } : prev));
      const patchList = (list: HydratedPost[]) =>
        list.map((p) =>
          p.authorId === updated.id
            ? {
                ...p,
                author: updated,
                comments: p.comments.map((c) =>
                  c.authorId === updated.id
                    ? {
                        ...c,
                        authorName: updated.displayName,
                        authorAvatar: updated.avatar,
                        authorAvatarShape: updated.avatarShape,
                        authorColor: updated.color,
                      }
                    : c
                ),
              }
            : p
        );
      setPosts(patchList);
      setCommunityPosts(patchList);
      return;
    }

    if (msg.type === 'feed:post_created' && msg.post) {
      const nextPost = personalizePost(msg.post);
      setCommunityPosts((prev) =>
        prev.some((p) => p.id === nextPost.id) ? prev : [nextPost, ...prev]
      );
      setPosts((prev) => {
        if (profile?.id !== nextPost.authorId) return prev;
        return prev.some((p) => p.id === nextPost.id) ? prev : [nextPost, ...prev];
      });
      return;
    }

    if (msg.type === 'feed:post_updated' && msg.post) {
      const nextPost = personalizePost(msg.post);
      setPosts((prev) => prev.map((p) => (p.id === nextPost.id ? nextPost : p)));
      setCommunityPosts((prev) => prev.map((p) => (p.id === nextPost.id ? nextPost : p)));
      return;
    }

    if (msg.type === 'feed:post_deleted' && msg.postId) {
      setPosts((prev) => prev.filter((p) => p.id !== msg.postId));
      setCommunityPosts((prev) => prev.filter((p) => p.id !== msg.postId));
    }
  }, [liveEvent?.seq, currentUser.id, profile?.id]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!isOwner) return;
    setSavingProfile(true);
    try {
      const res = await apiFetch<{ profile: PublicUserProfile }>('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({
          displayName: editName,
          bio: editBio,
          color: editColor,
          avatar: editAvatar,
          avatarShape: editAvatarShape,
          avatarAdjust: editAvatarAdj,
          cover: editCover,
          coverAdjust: editCoverAdj,
        }),
      });
      setProfile(res.profile);
      onProfileUpdated(res.profile);
      setEditing(false);
      showToast('Perfil atualizado!');
      await loadProfile();
    } catch (err: any) {
      showToast(err?.message || 'Erro ao salvar perfil.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await readFileAsDataUrl(file);
    setEditAvatar(dataUrl);
    setEditAvatarAdj({ zoom: 1, x: 50, y: 50 });
  }

  async function handleCoverUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await readFileAsDataUrl(file);
    setEditCover(dataUrl);
    setEditCoverAdj({ zoom: 1, x: 50, y: 50 });
  }

  async function handlePostAttachment(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await readFileAsDataUrl(file);
    setAttachment({
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      dataUrl,
    });
  }

  async function handlePublishPost(e: React.FormEvent) {
    e.preventDefault();
    setPublishing(true);
    try {
      const res = await apiFetch<{ post: HydratedPost }>('/api/posts', {
        method: 'POST',
        body: JSON.stringify({
          type: postType,
          title: postTitle,
          text: postText,
          pollQuestion: postType === 'poll' ? pollQuestion : undefined,
          pollOptions: postType === 'poll' ? pollOptions : undefined,
          attachment: postType === 'file' ? attachment : undefined,
        }),
      });
      setPosts((prev) => (prev.some((p) => p.id === res.post.id) ? prev : [res.post, ...prev]));
      setCommunityPosts((prev) =>
        prev.some((p) => p.id === res.post.id) ? prev : [res.post, ...prev]
      );
      setPostTitle('');
      setPostText('');
      setPollQuestion('');
      setPollOptions(['', '']);
      setAttachment(null);
      showToast('Publicação enviada!');
    } catch (err: any) {
      showToast(err?.message || 'Não foi possível publicar.');
    } finally {
      setPublishing(false);
    }
  }

  function updateHydratedPost(updated: HydratedPost) {
    setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    setCommunityPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }

  async function handleLike(postId: string) {
    try {
      const res = await apiFetch<{ post: HydratedPost }>(`/api/posts/${postId}/like`, { method: 'POST' });
      updateHydratedPost(res.post);
    } catch (err: any) {
      showToast(err?.message || 'Erro ao curtir.');
    }
  }

  async function handleVote(postId: string, optionId: string) {
    try {
      const res = await apiFetch<{ post: HydratedPost }>(`/api/posts/${postId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ optionId }),
      });
      updateHydratedPost(res.post);
    } catch (err: any) {
      showToast(err?.message || 'Erro ao votar.');
    }
  }

  async function handleComment(postId: string) {
    const text = (commentInputs[postId] || '').trim();
    if (!text) return;
    try {
      const res = await apiFetch<{ post: HydratedPost }>(`/api/posts/${postId}/comment`, {
        method: 'POST',
        body: JSON.stringify({ text }),
      });
      updateHydratedPost(res.post);
      setCommentInputs((prev) => ({ ...prev, [postId]: '' }));
    } catch (err: any) {
      showToast(err?.message || 'Erro ao comentar.');
    }
  }

  async function handleDeletePost(postId: string) {
    try {
      await apiFetch(`/api/posts/${postId}`, { method: 'DELETE' });
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      setCommunityPosts((prev) => prev.filter((p) => p.id !== postId));
      showToast('Publicação apagada.');
    } catch (err: any) {
      showToast(err?.message || 'Erro ao apagar publicação.');
    }
  }

  async function handleSendFriendRequest() {
    if (!profile) return;
    try {
      const res = await apiFetch<{ status: string }>('/api/friends/request', {
        method: 'POST',
        body: JSON.stringify({ targetIdentifier: profile.id }),
      });
      onFriendAdded();
      showToast(
        res.status === 'accepted'
          ? `Você e ${profile.displayName} agora são amigos!`
          : `Solicitação de amizade enviada para ${profile.displayName}.`
      );
      if (res.status === 'accepted') setIsFriend(true);
    } catch (err: any) {
      showToast(err?.message || 'Não foi possível enviar solicitação.');
    }
  }

  function renderCoverStyle(coverVal: string, adj: ImageAdjust) {
    if (!coverVal) return { background: PROFILE_COVER_PRESETS[0] };
    if (isSafeGradientCss(coverVal)) {
      return {
        backgroundImage: coverVal,
        backgroundSize: `${Math.round((adj?.zoom ?? 1) * 100)}% ${Math.round((adj?.zoom ?? 1) * 100)}%`,
        backgroundPosition: `${adj?.x ?? 50}% ${adj?.y ?? 50}%`,
        backgroundRepeat: 'no-repeat',
      };
    }
    return undefined;
  }

  const baseDisplayedPosts = tab === 'profile' ? posts : communityPosts;
  const displayedPosts =
    feedFilter === 'all'
      ? baseDisplayedPosts
      : baseDisplayedPosts.filter((p) => p.type === feedFilter);
  const activeCover = editing ? editCover : profile?.cover || '';
  const activeCoverAdj = editing ? editCoverAdj : profile?.coverAdjust || { zoom: 1, x: 50, y: 50 };
  const isImageCover = Boolean(activeCover) && !isSafeGradientCss(activeCover);
  const activeAvatarShape = editing
    ? editAvatarShape
    : normalizeAvatarShape(profile?.avatarShape);
  const frameShapeStyle = getAvatarShapeStyle(activeAvatarShape);

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/65 backdrop-blur-sm flex items-start justify-center p-3 sm:p-6 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl n-bg-popup border n-border-strong rounded-2xl n-shadow overflow-hidden animate-pop my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-4 py-3 border-b n-border n-bg-sidebar flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setTab('profile')}
              className={`px-3 py-1 rounded-lg font-medium flex items-center gap-1.5 transition ${
                tab === 'profile' ? 'n-active n-text font-semibold' : 'n-text-sec n-hover'
              }`}
            >
              <UserIcon className="w-3.5 h-3.5" /> Perfil
            </button>
            <button
              type="button"
              onClick={() => setTab('community')}
              className={`px-3 py-1 rounded-lg font-medium flex items-center gap-1.5 transition ${
                tab === 'community' ? 'n-active n-text font-semibold' : 'n-text-sec n-hover'
              }`}
            >
              <Globe className="w-3.5 h-3.5" /> Comunidade ({communityPosts.length})
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar perfil"
            className="p-1.5 rounded-lg n-hover n-text-sec"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading || !profile ? (
          <div className="p-10 text-center text-xs n-text-muted">Carregando perfil...</div>
        ) : (
          <div className="max-h-[82vh] overflow-y-auto">
            {tab === 'profile' && (
              <>
                {/* Cover Banner */}
                <div
                  className="relative h-40 sm:h-48 w-full overflow-hidden border-b n-border"
                  style={renderCoverStyle(activeCover, activeCoverAdj)}
                >
                  {isImageCover && (
                    <img
                      src={activeCover}
                      alt="Capa do perfil"
                      className="w-full h-full object-cover"
                      style={{
                        objectPosition: `${activeCoverAdj.x}% ${activeCoverAdj.y}%`,
                        transform: `scale(${activeCoverAdj.zoom})`,
                        transformOrigin: `${activeCoverAdj.x}% ${activeCoverAdj.y}%`,
                      }}
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent pointer-events-none" />
                </div>

                {/* Profile Header Info */}
                <div className="px-5 pb-4 -mt-10 relative">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="flex items-end gap-3.5">
                      <div
                        className={`${frameShapeStyle.radiusClass} p-1 n-bg-card border n-border-strong shadow-lg`}
                        style={
                          frameShapeStyle.clipPath
                            ? { clipPath: frameShapeStyle.clipPath }
                            : undefined
                        }
                      >
                        <UserAvatar
                          name={editing ? editName : profile.displayName}
                          avatar={editing ? editAvatar : profile.avatar}
                          shape={activeAvatarShape}
                          adjust={editing ? editAvatarAdj : profile.avatarAdjust}
                          color={editing ? editColor : profile.color}
                          size={82}
                        />
                      </div>
                      <div className="pb-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2
                            className="text-xl font-bold n-text leading-tight"
                            style={{ fontFamily: 'var(--font-display)' }}
                          >
                            {profile.displayName}
                          </h2>
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: profile.color }}
                            title="Cor no app e cursores"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs n-text-sec">
                          <span className="inline-flex items-center gap-1 font-medium" title="@ permanente">
                            {profile.handle}
                            <Lock className="w-3 h-3 n-text-muted" aria-hidden="true" />
                          </span>
                          <span className="opacity-35">·</span>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(profile.id);
                              setCopiedId(true);
                              setTimeout(() => setCopiedId(false), 1800);
                              showToast(`ID ${profile.id} copiado!`);
                            }}
                            className="inline-flex items-center gap-1 font-mono text-[11px] px-1.5 py-0.5 rounded border n-border n-bg-card n-hover wx-tabular"
                            title="Copiar ID único para convites"
                          >
                            {profile.id}
                            {copiedId ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3 n-text-muted" />
                            )}
                          </button>
                          <span className="opacity-35">·</span>
                          <span className="wx-tabular">{friendsCount} amigos</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 pb-1">
                      {isOwner ? (
                        <button
                          type="button"
                          onClick={() => setEditing((v) => !v)}
                          className="px-3 py-1.5 rounded-xl border n-border-strong n-bg-card n-hover text-xs font-medium flex items-center gap-1.5"
                        >
                          <Edit3 className="w-3.5 h-3.5 n-accent-text" />
                          {editing ? 'Fechar Edição' : 'Editar Perfil & Fotos'}
                        </button>
                      ) : (
                        <>
                          {!isFriend && !friends.some((f) => f.id === profile.id) && (
                            <button
                              type="button"
                              onClick={handleSendFriendRequest}
                              className="px-3 py-1.5 rounded-xl n-accent-bg text-neutral-950 text-xs font-semibold flex items-center gap-1.5"
                            >
                              <UserPlus className="w-3.5 h-3.5" /> Adicionar Amigo
                            </button>
                          )}
                          {onInviteToProject && (
                            <button
                              type="button"
                              onClick={() => onInviteToProject(profile)}
                              className="px-3 py-1.5 rounded-xl border n-border n-bg-card n-hover text-xs font-medium"
                            >
                              Convidar p/ Projeto
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <p className="mt-3 text-xs sm:text-[13px] n-text-sec leading-relaxed whitespace-pre-wrap">
                    {profile.bio || 'Sem biografia ainda.'}
                  </p>

                  {/* Owner Profile & Photo Adjustment Editor */}
                  {isOwner && editing && (
                    <form
                      onSubmit={handleSaveProfile}
                      className="mt-4 p-4 rounded-2xl border n-border-strong n-bg-card space-y-4 text-xs"
                    >
                      <div className="flex items-center justify-between border-b n-border pb-2">
                        <span className="font-semibold flex items-center gap-1.5">
                          <SlidersHorizontal className="w-3.5 h-3.5 n-accent-text" /> Personalizar Perfil, Foto & Capa
                        </span>
                        <span className="text-[11px] n-text-muted flex items-center gap-1">
                          <Lock className="w-3 h-3" /> {profile.handle} é fixo
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] n-text-sec mb-1">Nome de exibição</label>
                          <input
                            type="text"
                            required
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full px-3 py-1.5 rounded-lg border n-border n-bg-main n-text outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] n-text-sec mb-1">@usuário (permanente)</label>
                          <input
                            type="text"
                            readOnly
                            disabled
                            value={profile.handle}
                            className="w-full px-3 py-1.5 rounded-lg border n-border n-bg-sidebar n-text-muted opacity-75 cursor-not-allowed"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] n-text-sec mb-1">Biografia</label>
                        <textarea
                          rows={2}
                          value={editBio}
                          onChange={(e) => setEditBio(e.target.value)}
                          placeholder="Conte sobre você, seus interesses e projetos..."
                          className="w-full px-3 py-1.5 rounded-lg border n-border n-bg-main n-text outline-none"
                        />
                      </div>

                      <div>
                        <span className="block text-[11px] n-text-sec mb-1.5">Cor do Perfil, Chat & Cursores</span>
                        <div className="flex flex-wrap gap-1.5">
                          {USER_CURSOR_PALETTE.map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => setEditColor(c)}
                              className={`w-6 h-6 rounded-full border ${
                                editColor === c ? 'ring-2 ring-white scale-110' : 'opacity-75'
                              }`}
                              style={{ backgroundColor: c }}
                            />
                          ))}
                        </div>
                      </div>

                      {/* Avatar Upload, Gradient Generator, Shape & Framing Controls */}
                      <div className="p-3 rounded-xl border n-border n-bg-sidebar space-y-2.5">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <span className="font-semibold">Foto de Perfil, Degradê & Formato</span>
                          <div className="flex items-center flex-wrap gap-1.5">
                            <select
                              aria-label="Tipo de degradê do avatar"
                              value={avatarGradStyle}
                              onChange={(e) =>
                                setAvatarGradStyle(e.target.value as GradientStyleType | 'random')
                              }
                              className="px-2 py-1 rounded-lg border n-border n-bg-main outline-none text-[11px]"
                            >
                              {GRADIENT_STYLES.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => {
                                const g = generateRandomGradient(avatarGradStyle);
                                setEditAvatar(g.css);
                                setEditAvatarAdj({ zoom: 1, x: 50, y: 50 });
                              }}
                              className="px-2.5 py-1 rounded-lg n-accent-bg text-neutral-950 font-semibold flex items-center gap-1"
                            >
                              <Sparkles className="w-3 h-3" /> Gerar Degradê
                            </button>
                            <label className="px-2.5 py-1 rounded-lg border n-border n-bg-card n-hover cursor-pointer flex items-center gap-1">
                              <Upload className="w-3 h-3" /> Enviar Foto
                              <input type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
                            </label>
                            {editAvatar && (
                              <button
                                type="button"
                                onClick={() => setEditAvatar('')}
                                className="text-rose-400 hover:underline text-[11px]"
                              >
                                Remover
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Avatar Shape Selector */}
                        <div className="flex items-center flex-wrap gap-1.5">
                          <span className="text-[11px] n-text-muted mr-1">Formato:</span>
                          {AVATAR_SHAPE_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setEditAvatarShape(opt.id)}
                              className={`px-2.5 py-1 rounded-lg border text-[11px] transition ${
                                editAvatarShape === opt.id
                                  ? 'n-accent-border n-active n-text font-semibold'
                                  : 'n-border n-bg-card n-text-sec n-hover'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>

                        {editAvatar && (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                            <label className="space-y-1">
                              <span className="flex justify-between text-[10.5px] n-text-muted">
                                <span>Zoom</span>
                                <span className="wx-tabular">{editAvatarAdj.zoom}x</span>
                              </span>
                              <input
                                type="range"
                                min="1"
                                max="3"
                                step="0.05"
                                value={editAvatarAdj.zoom}
                                onChange={(e) =>
                                  setEditAvatarAdj((a) => ({ ...a, zoom: Number(e.target.value) }))
                                }
                                className="w-full accent-blue-400"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="flex justify-between text-[10.5px] n-text-muted">
                                <span>Horizontal</span>
                                <span className="wx-tabular">{editAvatarAdj.x}%</span>
                              </span>
                              <input
                                type="range"
                                min="0"
                                max="100"
                                value={editAvatarAdj.x}
                                onChange={(e) =>
                                  setEditAvatarAdj((a) => ({ ...a, x: Number(e.target.value) }))
                                }
                                className="w-full accent-blue-400"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="flex justify-between text-[10.5px] n-text-muted">
                                <span>Vertical</span>
                                <span className="wx-tabular">{editAvatarAdj.y}%</span>
                              </span>
                              <input
                                type="range"
                                min="0"
                                max="100"
                                value={editAvatarAdj.y}
                                onChange={(e) =>
                                  setEditAvatarAdj((a) => ({ ...a, y: Number(e.target.value) }))
                                }
                                className="w-full accent-blue-400"
                              />
                            </label>
                          </div>
                        )}
                      </div>

                      {/* Cover Upload, Gradient Generator, Presets & Adjustment Controls */}
                      <div className="p-3 rounded-xl border n-border n-bg-sidebar space-y-2.5">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <span className="font-semibold">Capa do Perfil, Degradê & Posição</span>
                          <div className="flex items-center flex-wrap gap-1.5">
                            <select
                              aria-label="Tipo de degradê da capa"
                              value={coverGradStyle}
                              onChange={(e) =>
                                setCoverGradStyle(e.target.value as GradientStyleType | 'random')
                              }
                              className="px-2 py-1 rounded-lg border n-border n-bg-main outline-none text-[11px]"
                            >
                              {GRADIENT_STYLES.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => {
                                const g = generateRandomGradient(coverGradStyle);
                                setEditCover(g.css);
                                setEditCoverAdj({ zoom: 1, x: 50, y: 50 });
                              }}
                              className="px-2.5 py-1 rounded-lg n-accent-bg text-neutral-950 font-semibold flex items-center gap-1"
                            >
                              <Sparkles className="w-3 h-3" /> Gerar Capa
                            </button>
                            <label className="px-2.5 py-1 rounded-lg border n-border n-bg-card n-hover cursor-pointer flex items-center gap-1">
                              <Upload className="w-3 h-3" /> Enviar Imagem
                              <input type="file" accept="image/*" className="hidden" onChange={handleCoverUpload} />
                            </label>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {PROFILE_COVER_PRESETS.map((g, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setEditCover(g)}
                              className="w-12 h-6 rounded-md border n-border"
                              style={{ background: g }}
                              title={`Capa gradiente ${idx + 1}`}
                            />
                          ))}
                        </div>
                        {editCover && (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                            <label className="space-y-1">
                              <span className="flex justify-between text-[10.5px] n-text-muted">
                                <span>Zoom da Capa</span>
                                <span className="wx-tabular">{editCoverAdj.zoom}x</span>
                              </span>
                              <input
                                type="range"
                                min="1"
                                max="3"
                                step="0.05"
                                value={editCoverAdj.zoom}
                                onChange={(e) =>
                                  setEditCoverAdj((a) => ({ ...a, zoom: Number(e.target.value) }))
                                }
                                className="w-full accent-blue-400"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="flex justify-between text-[10.5px] n-text-muted">
                                <span>Posição X</span>
                                <span className="wx-tabular">{editCoverAdj.x}%</span>
                              </span>
                              <input
                                type="range"
                                min="0"
                                max="100"
                                value={editCoverAdj.x}
                                onChange={(e) =>
                                  setEditCoverAdj((a) => ({ ...a, x: Number(e.target.value) }))
                                }
                                className="w-full accent-blue-400"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="flex justify-between text-[10.5px] n-text-muted">
                                <span>Posição Y</span>
                                <span className="wx-tabular">{editCoverAdj.y}%</span>
                              </span>
                              <input
                                type="range"
                                min="0"
                                max="100"
                                value={editCoverAdj.y}
                                onChange={(e) =>
                                  setEditCoverAdj((a) => ({ ...a, y: Number(e.target.value) }))
                                }
                                className="w-full accent-blue-400"
                              />
                            </label>
                          </div>
                        )}
                      </div>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditing(false)}
                          className="px-3 py-1.5 rounded-lg border n-border n-hover"
                        >
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          disabled={savingProfile}
                          className="px-4 py-1.5 rounded-lg n-accent-bg text-neutral-950 font-semibold"
                        >
                          {savingProfile ? 'Salvando...' : 'Salvar Alterações'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </>
            )}

            {/* Post Composer (visible on own profile or community tab) */}
            {(isOwner || tab === 'community') && (
              <div className="px-5 py-3 border-t border-b n-border n-bg-sidebar/40">
                <form onSubmit={handlePublishPost} className="space-y-2.5 text-xs">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPostType('text')}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] flex items-center gap-1 ${
                        postType === 'text' ? 'n-active n-border-strong font-semibold' : 'n-border n-text-sec'
                      }`}
                    >
                      <FileText className="w-3 h-3" /> Texto
                    </button>
                    <button
                      type="button"
                      onClick={() => setPostType('poll')}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] flex items-center gap-1 ${
                        postType === 'poll' ? 'n-active n-border-strong font-semibold' : 'n-border n-text-sec'
                      }`}
                    >
                      <BarChart2 className="w-3 h-3" /> Enquete
                    </button>
                    <button
                      type="button"
                      onClick={() => setPostType('file')}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] flex items-center gap-1 ${
                        postType === 'file' ? 'n-active n-border-strong font-semibold' : 'n-border n-text-sec'
                      }`}
                    >
                      <Upload className="w-3 h-3" /> Arquivo
                    </button>
                  </div>

                  {postType === 'poll' ? (
                    <div className="space-y-2 p-3 rounded-xl border n-border n-bg-card">
                      <input
                        type="text"
                        value={pollQuestion}
                        onChange={(e) => setPollQuestion(e.target.value)}
                        placeholder="Pergunta da enquete..."
                        className="w-full px-3 py-1.5 rounded-lg border n-border n-bg-main outline-none font-medium"
                      />
                      <div className="space-y-1.5">
                        {pollOptions.map((opt, idx) => (
                          <div key={idx} className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={opt}
                              onChange={(e) =>
                                setPollOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                              }
                              placeholder={`Opção ${idx + 1}`}
                              className="flex-1 px-2.5 py-1 rounded-lg border n-border n-bg-main outline-none"
                            />
                            {pollOptions.length > 2 && (
                              <button
                                type="button"
                                onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                                className="p-1 rounded n-hover text-rose-400"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                        {pollOptions.length < 6 && (
                          <button
                            type="button"
                            onClick={() => setPollOptions((prev) => [...prev, ''])}
                            className="text-[11px] n-accent-text flex items-center gap-1 hover:underline"
                          >
                            <Plus className="w-3 h-3" /> Adicionar opção
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      <input
                        type="text"
                        value={postTitle}
                        onChange={(e) => setPostTitle(e.target.value)}
                        placeholder="Título opcional..."
                        className="w-full px-3 py-1.5 rounded-xl border n-border n-bg-card outline-none"
                      />
                      <textarea
                        rows={2}
                        value={postText}
                        onChange={(e) => setPostText(e.target.value)}
                        placeholder="Compartilhe uma ideia, atualização ou arquivo no seu perfil..."
                        className="w-full px-3 py-2 rounded-xl border n-border n-bg-card outline-none"
                      />
                    </>
                  )}

                  {postType === 'file' && (
                    <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-dashed n-border-strong n-bg-card">
                      <label className="cursor-pointer flex items-center gap-2 text-xs n-accent-text hover:underline">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{attachment ? attachment.name : 'Selecionar arquivo para publicar...'}</span>
                        <input type="file" className="hidden" onChange={handlePostAttachment} />
                      </label>
                      {attachment && (
                        <span className="text-[11px] n-text-muted wx-tabular">
                          {formatBytes(attachment.size)}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={publishing}
                      className="px-4 py-1.5 rounded-xl n-accent-bg text-neutral-950 font-semibold flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {publishing ? 'Publicando...' : 'Publicar'}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* Posts Feed */}
            <div className="p-5 space-y-3">
              {/* Organized Post Category Filters */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {(
                    [
                      { id: 'all', label: `Todas (${baseDisplayedPosts.length})` },
                      {
                        id: 'text',
                        label: `Textos (${baseDisplayedPosts.filter((p) => p.type === 'text').length})`,
                      },
                      {
                        id: 'poll',
                        label: `Enquetes (${baseDisplayedPosts.filter((p) => p.type === 'poll').length})`,
                      },
                      {
                        id: 'file',
                        label: `Arquivos (${baseDisplayedPosts.filter((p) => p.type === 'file').length})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFeedFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg border transition wx-tabular ${
                        feedFilter === f.id
                          ? 'n-accent-border n-active n-text font-semibold'
                          : 'n-border n-bg-card n-text-sec n-hover'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {displayedPosts.length === 0 ? (
                <div className="text-center py-8 text-xs n-text-muted border n-border rounded-2xl n-bg-card">
                  Nenhuma publicação nesta categoria ainda.
                </div>
              ) : (
                displayedPosts.map((post) => (
                  <article key={post.id} className="p-4 rounded-2xl border n-border n-bg-card space-y-3 text-xs">
                    {/* Post Header */}
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (post.author) {
                            setTab('profile');
                            onOpenProfile(post.author.id);
                          }
                        }}
                        className="flex items-center gap-2.5 text-left group"
                      >
                        <UserAvatar
                          name={post.author?.displayName || 'Usuário'}
                          avatar={post.author?.avatar}
                          shape={post.author?.avatarShape}
                          adjust={post.author?.avatarAdjust}
                          color={post.author?.color}
                          size={32}
                        />
                        <div>
                          <div className="font-semibold n-text group-hover:underline">
                            {post.author?.displayName || 'Usuário'}
                          </div>
                          <div className="text-[10.5px] n-text-muted">
                            {post.author?.handle} · {formatTimeAgo(post.createdAt)}
                          </div>
                        </div>
                      </button>
                      {post.authorId === currentUser.id && (
                        <button
                          type="button"
                          onClick={() => handleDeletePost(post.id)}
                          title="Apagar publicação"
                          aria-label="Apagar publicação"
                          className="p-1.5 rounded-lg n-hover text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Content */}
                    {post.title && <h4 className="text-sm font-semibold n-text">{post.title}</h4>}
                    {post.text && (
                      <p className="n-text-sec leading-relaxed whitespace-pre-wrap">{post.text}</p>
                    )}

                    {/* Poll */}
                    {post.type === 'poll' && post.pollStats && (
                      <div className="p-3 rounded-xl border n-border n-bg-sidebar space-y-2">
                        <div className="font-semibold n-text">{post.pollQuestion}</div>
                        <div className="space-y-1.5">
                          {post.pollStats.items.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => handleVote(post.id, opt.id)}
                              className={`w-full relative overflow-hidden px-3 py-2 rounded-lg border text-left transition ${
                                opt.votedByViewer ? 'n-accent-border font-semibold' : 'n-border n-hover'
                              }`}
                            >
                              <div
                                className="absolute inset-y-0 left-0 opacity-20 n-accent-bg transition-all"
                                style={{ width: `${opt.percent}%` }}
                              />
                              <div className="relative flex items-center justify-between gap-2">
                                <span>
                                  {opt.label} {opt.votedByViewer ? '✓' : ''}
                                </span>
                                <span className="text-[11px] n-text-sec wx-tabular">
                                  {opt.percent}% ({opt.count})
                                </span>
                              </div>
                            </button>
                          ))}
                        </div>
                        <div className="text-[10.5px] n-text-muted wx-tabular">
                          {post.pollStats.totalVotes} voto(s) no total
                        </div>
                      </div>
                    )}

                    {/* File Attachment */}
                    {post.attachment && (
                      <div className="rounded-xl border n-border n-bg-sidebar overflow-hidden">
                        {post.attachment.mimeType.startsWith('image/') && (
                          <img
                            src={post.attachment.dataUrl}
                            alt={post.attachment.name}
                            className="max-h-72 w-full object-contain bg-black/30"
                          />
                        )}
                        <div className="px-3 py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-medium n-text truncate">{post.attachment.name}</div>
                            <div className="text-[10.5px] n-text-muted wx-tabular">
                              {formatBytes(post.attachment.size)}
                            </div>
                          </div>
                          <a
                            href={post.attachment.dataUrl}
                            download={post.attachment.name}
                            className="px-2.5 py-1 rounded-lg border n-border n-hover flex items-center gap-1 shrink-0"
                          >
                            <Download className="w-3.5 h-3.5 n-accent-text" /> Baixar
                          </a>
                        </div>
                      </div>
                    )}

                    {/* Actions: Like & Comment */}
                    <div className="pt-2 border-t n-border flex items-center gap-4 text-[11px]">
                      <button
                        type="button"
                        onClick={() => handleLike(post.id)}
                        className={`flex items-center gap-1.5 transition ${
                          post.likedByViewer ? 'text-rose-400 font-semibold' : 'n-text-sec n-hover'
                        }`}
                      >
                        <Heart className={`w-3.5 h-3.5 ${post.likedByViewer ? 'fill-rose-400' : ''}`} />
                        <span className="wx-tabular">{post.likeCount}</span> Curtir
                      </button>
                      <span className="flex items-center gap-1.5 n-text-sec">
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span className="wx-tabular">{post.comments.length}</span> Comentários
                      </span>
                    </div>

                    {/* Comments */}
                    {post.comments.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        {post.comments.map((c) => (
                          <div key={c.id} className="px-2.5 py-1.5 rounded-lg n-bg-sidebar flex items-start gap-2">
                            <UserAvatar
                              name={c.authorName}
                              avatar={c.authorAvatar}
                              shape={c.authorAvatarShape}
                              color={c.authorColor}
                              size={22}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 text-[10.5px]">
                                <span className="font-semibold" style={{ color: c.authorColor }}>
                                  {c.authorName}
                                </span>
                                <span className="n-text-muted">{c.authorHandle}</span>
                              </div>
                              <p className="text-[11.5px] n-text-sec whitespace-pre-wrap">{c.text}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Add Comment */}
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={commentInputs[post.id] || ''}
                        onChange={(e) =>
                          setCommentInputs((prev) => ({ ...prev, [post.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleComment(post.id);
                          }
                        }}
                        placeholder="Escrever um comentário..."
                        className="flex-1 px-2.5 py-1.5 rounded-lg border n-border n-bg-main outline-none text-[11.5px]"
                      />
                      <button
                        type="button"
                        onClick={() => handleComment(post.id)}
                        className="px-2.5 py-1.5 rounded-lg border n-border n-hover text-[11px] font-medium"
                      >
                        Enviar
                      </button>
                    </div>
                  </article>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
