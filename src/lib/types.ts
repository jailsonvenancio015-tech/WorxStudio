import type {
  CollabRole,
  EditHistoryEntry,
  GuestPermission,
  ImageAdjust,
  PostComment,
  PublicUserProfile,
} from './domain';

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

export interface SessionUser extends PublicUserProfile {
  workspaceUpdatedAt: number;
  notifications: NotificationItem[];
  editHistory: EditHistoryEntry[];
}

export interface FriendProfile extends PublicUserProfile {
  favorite: boolean;
  addedAt: number;
}

export interface FriendRequestView {
  id: string;
  createdAt: number;
  user: PublicUserProfile;
}

export interface RoomSummary {
  roomId: string;
  hostUserId: string;
  hostProfile: PublicUserProfile | null;
  pageId: string;
  pageTitle: string;
  isHosting: boolean;
  role: CollabRole | null;
  guests: GuestPermission[];
  chatCount: number;
  rev?: number;
  updatedAt: number;
}

export interface WorkspacePageSummary {
  id: string;
  title: string;
  icon: string;
  folderName?: string;
  blocksCount: number;
  updatedAt: number;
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

export interface RoomFullState extends RoomSummary {
  projectData: Record<string, unknown>;
  chatMessages: ChatMessage[];
  editHistory: EditHistoryEntry[];
  snapshots: RoomSnapshot[];
  onlineUsers: Array<{
    userId: string;
    displayName: string;
    handle: string;
    color: string;
  }>;
}

export interface RemoteCursor {
  userId: string;
  displayName: string;
  handle: string;
  color: string;
  x: number;
  y: number;
  blockId?: string | null;
  pageId?: string;
  lastSeen: number;
}

export interface HydratedPost {
  id: string;
  authorId: string;
  type: 'text' | 'poll' | 'file';
  title?: string;
  text: string;
  pollQuestion?: string;
  pollOptions?: Array<{ id: string; label: string; votes: string[] }>;
  pollStats?: {
    totalVotes: number;
    items: Array<{
      id: string;
      label: string;
      count: number;
      percent: number;
      votedByViewer: boolean;
    }>;
  } | null;
  attachment?: {
    name: string;
    mimeType: string;
    size: number;
    dataUrl: string;
  };
  author: PublicUserProfile | null;
  likeCount: number;
  likedByViewer: boolean;
  comments: PostComment[];
  createdAt: number;
}

export interface SessionPayload {
  authenticated?: boolean;
  user?: SessionUser;
  workspaceData?: Record<string, unknown> | null;
  savedAccounts: PublicUserProfile[];
  friends?: FriendProfile[];
  incomingRequests?: FriendRequestView[];
  outgoingRequests?: FriendRequestView[];
  rooms?: RoomSummary[];
  wsToken?: string;
}
