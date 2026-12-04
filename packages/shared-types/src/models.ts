export type RoomStatus = 'ACTIVE' | 'INACTIVE' | 'CLOSED';
export type QueueStatus = 'REQUESTED' | 'PENDING' | 'PLAYING' | 'PLAYED' | 'SKIPPED';
export type ParticipantRole = 'host' | 'guest' | 'display';

export interface RoomMember {
  socketId: string;
  nickname: string;
  role: ParticipantRole;
  isHost: boolean;
  joinedAt: number;
}

export interface Room {
  id: string;
  code: string;
  hostToken: string;
  title?: string | null;
  status: string;
  currentQueueItemId?: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  queueItems?: QueueItem[];
  sessions?: GuestSession[];
}

export interface QueueItem {
  id: string;
  roomId: string;
  videoId: string;
  title: string;
  thumbnailUrl: string;
  channelTitle: string;
  durationSeconds: number;
  addedBy: string;
  singer?: string | null;
  status: QueueStatus;
  orderIndex: number;
  playedAt?: Date | string | null;
  createdAt: Date | string;
}

export interface GuestSession {
  id: string;
  roomId: string;
  socketId: string;
  nickname: string;
  ipHash: string;
  joinedAt: Date | string;
  lastActiveAt: Date | string;
}

export interface TrackItem {
  id?: string;
  videoId: string;
  title: string;
  thumbnailUrl: string;
  channelTitle: string;
  durationSeconds: number;
  durationFormatted?: string;
  addedBy?: string;
}

export interface RoomState {
  roomId: string;
  roomCode: string;
  title?: string;
  currentTrack: QueueItem | null;
  queue: QueueItem[];
  history?: QueueItem[];
  members?: RoomMember[];
  guestCount: number;
  isPlaying: boolean;
  currentTime?: number;
  duration?: number;
  settings?: RoomSettings;
  requests?: QueueItem[];
  skipVote?: SkipVote;
  playbackDevice?: PlaybackDevice | null;
  displayLeaseRequired?: boolean;
  status: string;
}

export interface RoomSettings {
  fairQueue: boolean;
  guestApproval: boolean;
  guestSeek: boolean;
  karaoke: boolean;
  skipMode: 'off' | 'auto' | 'host';
  skipThreshold: number;
}

export const defaultRoomSettings: RoomSettings = {
  fairQueue: false,
  guestApproval: false,
  guestSeek: true,
  karaoke: false,
  skipMode: 'off',
  skipThreshold: 2,
};

export interface SkipVote {
  trackId: string | null;
  voters: string[];
}

export interface PlaybackCheckpoint {
  trackId: string;
  currentTime: number;
  isPlaying: boolean;
}

export interface PlaybackDevice {
  socketId: string | null;
  role: 'host' | 'display';
  checkpoint?: PlaybackCheckpoint;
}

export interface PlaybackCommand {
  trackId: string;
  state: 'playing' | 'paused';
}
