import { ParticipantRole, QueueItem, RoomMember, RoomState } from './models';

export interface JoinRoomPayload {
  roomCode: string;
  nickname: string;
  role: ParticipantRole;
  hostToken?: string;
  displayToken?: string;
  displaySessionId?: string;
  guestKey?: string;
}

export interface AddQueueItemPayload {
  roomCode: string;
  videoId: string;
  title: string;
  thumbnailUrl: string;
  channelTitle: string;
  durationSeconds: number;
  addedBy: string;
  singer?: string;
}

export interface RemoveQueueItemPayload {
  roomCode: string;
  queueItemId: string;
  hostToken?: string;
  nickname?: string;
}

export interface ReorderQueuePayload {
  roomCode: string;
  sourceIndex: number;
  destinationIndex: number;
  hostToken: string;
}

export interface PlayerStateChangePayload {
  roomCode: string;
  trackId?: string;
  state: 'playing' | 'paused' | 'ended';
  currentTime: number;
  hostToken?: string;
}

export interface PlayerSkipPayload {
  roomCode: string;
  trackId?: string;
  hostToken?: string;
}

export interface PlayerSeekPayload {
  roomCode: string;
  trackId?: string;
  time: number;
  by?: string;
  hostToken?: string;
}

export interface PlayerTimeUpdatePayload {
  roomCode: string;
  persistPosition?: boolean;
  isPlaying?: boolean;
  trackId?: string;
  currentTime: number;
  duration: number;
}

export interface NowPlayingPayload {
  track: QueueItem | null;
  startedAt: number;
  isPlaying: boolean;
}

export interface ErrorMessagePayload {
  code: string;
  message: string;
}

export interface GuestJoinedPayload {
  nickname: string;
  guestCount: number;
  members?: RoomMember[];
}

export interface GuestLeftPayload {
  nickname: string;
  guestCount: number;
  members?: RoomMember[];
}

export interface TvPairCodePayload {
  code: string;
  expiresAt: number;
}

export interface TvPairedPayload {
  roomCode: string;
  displayToken: string;
  title?: string | null;
}

export interface HostPairTvPayload {
  roomCode: string;
  pairCode: string;
}

export interface HostPairTvAck {
  ok: boolean;
  error?: 'INVALID_PAIR_CODE' | 'UNAUTHORIZED_HOST' | 'ROOM_NOT_FOUND';
}
