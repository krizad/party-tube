'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  QueueItem,
  RoomMember,
  RoomState,
  AddQueueItemPayload,
  ParticipantRole,
  PlaybackDevice,
  PlaybackCommand,
} from '@partytube/shared-types';
import { defaultRoomSettings, type RoomSettings, type SkipVote } from '@partytube/shared-types';
import { toast } from 'sonner';
import { useTranslation } from '@/lib/i18n';

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:3001';

interface UsePartySocketProps {
  roomCode: string;
  nickname: string;
  role: ParticipantRole;
  hostToken?: string;
  displayToken?: string;
  displaySessionId?: string;
  onTrackChange?: (track: QueueItem | null) => void;
  onSeekCommand?: (time: number) => void;
}

export function usePartySocket({
  roomCode,
  nickname,
  role,
  hostToken,
  displayToken,
  displaySessionId,
  onTrackChange,
  onSeekCommand,
}: UsePartySocketProps) {
  const { t } = useTranslation();
  const socketRef = useRef<Socket | null>(null);
  const joinedRef = useRef(false);
  const trackIdRef = useRef<string | null>(null);
  const playbackStateRef = useRef<{ trackId: string; state: 'playing' | 'paused'; time: number } | null>(null);
  const pendingPlayback = useRef<{ roomCode: string; trackId: string; trackTitle?: string; kind: 'ended' | 'error' } | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [displayLeaseUntil, setDisplayLeaseUntil] = useState(0);
  const [playbackDevice, setPlaybackDevice] = useState<PlaybackDevice | null>();
  const [issuedDisplayToken, setIssuedDisplayToken] = useState<string>();
  const [playbackCommand, setPlaybackCommand] = useState<PlaybackCommand | null>(null);
  const [joinError, setJoinError] = useState<string>();
  const [socketId, setSocketId] = useState<string>();
  const [skipVote, setSkipVote] = useState<SkipVote>({ trackId: null, voters: [] });
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [history, setHistory] = useState<QueueItem[]>([]);
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [currentTrack, setCurrentTrack] = useState<QueueItem | null>(null);
  const [guestCount, setGuestCount] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);

  const onTrackChangeRef = useRef(onTrackChange);
  onTrackChangeRef.current = onTrackChange;

  const onSeekCommandRef = useRef(onSeekCommand);
  onSeekCommandRef.current = onSeekCommand;

  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (!roomCode || !nickname) return;

    const isLocal = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
    const socket: Socket = io(WS_URL, {
      transports: isLocal ? ['websocket', 'polling'] : ['polling'],
      upgrade: isLocal,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
    });

    socketRef.current = socket;

    let retryJoin: ReturnType<typeof setTimeout> | undefined;
    const joinRoom = () => {
      socket.emit('room:join', { roomCode, nickname, role, hostToken, displayToken, displaySessionId });
    };
    const heartbeat = role === 'display' ? setInterval(() => {
      if (socket.connected && joinedRef.current) socket.emit('player:display_heartbeat', { roomCode });
    }, 8000) : undefined;

    socket.on('connect', () => {
      setJoinError(undefined);
      setPlaybackCommand(null);
      joinRoom();
    });

    socket.on('disconnect', () => {
      joinedRef.current = false;
      clearTimeout(retryJoin);
      setIsConnected(false);
    });

    socket.on('room:state', (state: RoomState) => {
      const rejoining = !joinedRef.current;
      const trackId = state.currentTrack?.id ?? null;
      const trackChanged = trackId !== trackIdRef.current;
      trackIdRef.current = trackId;
      joinedRef.current = true;
      clearTimeout(retryJoin);
      setJoinError(undefined);
      setSocketId(socket.id);
      setIsConnected(true);
      setRoomState(state);
      setPlaybackDevice(state.playbackDevice);
      if (state.skipVote) setSkipVote(state.skipVote);
      setQueue(state.queue || []);
      if (state.history) setHistory(state.history);
      if (state.members) setMembers(state.members);
      setCurrentTrack(state.currentTrack || null);
      setGuestCount(state.guestCount);
      setIsPlaying(state.isPlaying);
      if (trackChanged || state.currentTime !== undefined) setCurrentTime(state.currentTime ?? 0);
      if (trackChanged || state.duration !== undefined) setDuration(state.duration ?? state.currentTrack?.durationSeconds ?? 0);

      const pending = pendingPlayback.current;
      if (pending && (pending.trackId !== trackId || pending.roomCode !== roomCode)) pendingPlayback.current = null;
      const ownsPlayback = state.playbackDevice === undefined ? role === 'host' : state.playbackDevice?.socketId === socket.id;
      if (rejoining && ownsPlayback && pending?.roomCode === roomCode && pending.trackId === trackId) {
        if (pending.kind === 'ended') {
          socket.emit('player:state_change', { roomCode, trackId, state: 'ended', currentTime: 0, hostToken });
        } else {
          socket.emit('player:playback_error', { roomCode, trackId, trackTitle: pending.trackTitle });
        }
      } else if (ownsPlayback && rejoining && playbackStateRef.current?.trackId === trackId) {
        const { state, time } = playbackStateRef.current;
        setCurrentTime(time);
        setIsPlaying(state === 'playing');
        socket.emit('player:state_change', { roomCode, trackId, state, currentTime: time, hostToken });
      }
    });

    socket.on('host:display_token', setIssuedDisplayToken);
    socket.on('player:display_lease', ({ validForMs }: { validForMs: number }) => {
      setDisplayLeaseUntil(Date.now() + Math.max(0, validForMs - 2500));
    });
    socket.on('player:device', (device: PlaybackDevice | null) => {
      if (!joinedRef.current) return;
      setPlaybackDevice(device);
      setPlaybackCommand(null);
    });
    socket.on('player:control_command', (command: PlaybackCommand) => {
      if (command.trackId === trackIdRef.current) setPlaybackCommand({ ...command });
    });

    socket.on('queue:updated', (updatedQueue: QueueItem[]) => {
      setQueue(updatedQueue);
    });

    socket.on('queue:history', (updatedHistory: QueueItem[]) => {
      setHistory(updatedHistory);
    });

    socket.on('room:members', (updatedMembers: RoomMember[]) => {
      setMembers(updatedMembers);
    });

    socket.on('track:now_playing', (data: { track: QueueItem | null; startedAt: number; isPlaying: boolean }) => {
      trackIdRef.current = data.track?.id ?? null;
      if (pendingPlayback.current?.trackId !== trackIdRef.current) pendingPlayback.current = null;
      setCurrentTrack(data.track);
      setIsPlaying(data.isPlaying);
      setCurrentTime(0);
      setDuration(data.track?.durationSeconds ?? 0);
      if (onTrackChangeRef.current) {
        onTrackChangeRef.current(data.track);
      }
      if (data.track && role !== 'display') {
        toast.info(`${tRef.current('nowPlaying')}: ${data.track.title}`);
      }
    });

    socket.on('toast:host_added', (data: { title: string }) => {
      if (role === 'display') return;
      toast.info(tRef.current('hostAddedToast', { title: data.title }));
    });

    socket.on('guest:joined', (data: { nickname: string; guestCount: number; members?: RoomMember[] }) => {
      setGuestCount(data.guestCount);
      if (data.members) setMembers(data.members);
      if (role !== 'display' && data.nickname && !data.members?.some((member) => member.socketId === socket.id && member.nickname === data.nickname)) {
        toast.success(tRef.current('joinedPartyToast', { nickname: data.nickname }));
      }
    });

    socket.on('guest:left', (data: { nickname: string; guestCount: number; members?: RoomMember[] }) => {
      setGuestCount(data.guestCount);
      if (data.members) setMembers(data.members);
    });

    socket.on('player:time_sync', (data: { trackId?: string; currentTime: number; duration: number }) => {
      if (data.trackId && data.trackId !== trackIdRef.current) return;
      setCurrentTime(data.currentTime);
      setDuration(data.duration);
    });

    socket.on('player:sync', (data: { trackId?: string; state: 'playing' | 'paused'; currentTime: number }) => {
      if (data.trackId && data.trackId !== trackIdRef.current) return;
      setCurrentTime(data.currentTime);
      setIsPlaying(data.state === 'playing');
    });

    socket.on('player:skip_votes', setSkipVote);

    socket.on('queue:added', ({ title, requested }: { title: string; requested?: boolean }) => {
      toast.success(tRef.current(requested ? 'songRequested' : 'songAddedToast', { title }));
    });

    socket.on('queue:playlist_restored', ({ count }: { count: number }) => {
      toast.success(tRef.current('playlistRestored', { count }));
    });

    socket.on('queue:removed', () => {
      toast.info(tRef.current('itemRemovedToast'));
    });

    socket.on('player:seek_command', (data: { time: number; trackId?: string; by?: string }) => {
      if (data.trackId && data.trackId !== trackIdRef.current) return;
      if (onSeekCommandRef.current) {
        onSeekCommandRef.current(data.time);
      }
    });

    socket.on('error:message', (err: { code: string; message: string }) => {
      if (!joinedRef.current && err.code === 'JOIN_ERROR' && socket.connected) {
        clearTimeout(retryJoin);
        retryJoin = setTimeout(joinRoom, 2000);
        return;
      }
      if (!joinedRef.current) {
        setJoinError(err.code);
        setDisplayLeaseUntil(0);
      }
      if (role !== 'display' || joinedRef.current) toast.error(err.message || 'An error occurred');
    });

    return () => {
      clearTimeout(retryJoin);
      clearInterval(heartbeat);
      socket.disconnect();
      joinedRef.current = false;
      socketRef.current = null;
    };
  }, [roomCode, nickname, role, hostToken, displayToken, displaySessionId]);

  useEffect(() => {
    if (!displayLeaseUntil) return;
    const timer = setTimeout(() => setDisplayLeaseUntil(0), Math.max(0, displayLeaseUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [displayLeaseUntil]);

  const addToQueue = useCallback(
    (track: Omit<AddQueueItemPayload, 'roomCode'>) => {
      if (!joinedRef.current || !socketRef.current?.connected) {
        toast.error(t('roomDisconnected'));
        return false;
      }
      socketRef.current.emit('queue:add', { ...track, roomCode });
      return true;
    },
    [roomCode, t],
  );

  const removeFromQueue = useCallback(
    (queueItemId: string) => {
      if (!joinedRef.current || !socketRef.current?.connected) {
        toast.error(t('roomDisconnected'));
        return;
      }
      socketRef.current.emit('queue:remove', { roomCode, queueItemId, hostToken, nickname });
    },
    [roomCode, hostToken, nickname, t],
  );

  const reorderQueue = useCallback(
    (sourceIndex: number, destinationIndex: number) => {
      if (!joinedRef.current || !socketRef.current?.connected || !hostToken) return;
      socketRef.current.emit('queue:reorder', { roomCode, sourceIndex, destinationIndex, hostToken });
    },
    [roomCode, hostToken],
  );

  const seekTrack = useCallback(
    (time: number) => {
      if (!joinedRef.current || !socketRef.current?.connected) return;
      socketRef.current.emit('player:seek', { roomCode, time, trackId: trackIdRef.current, by: nickname, hostToken });
    },
    [roomCode, nickname, hostToken],
  );

  const sendTimeUpdate = useCallback(
    (time: number, totalDuration: number, persistPosition = false, playing?: boolean) => {
      const trackId = trackIdRef.current;
      const playbackState = playbackStateRef.current;
      if (trackId && typeof playing === 'boolean') {
        playbackStateRef.current = { trackId, state: playing ? 'playing' : 'paused', time };
      } else if (playbackState?.trackId === trackId) {
        playbackState.time = time;
      }
      if (!joinedRef.current || !socketRef.current?.connected || !trackId) return;
      socketRef.current.emit('player:time_update', {
        roomCode, trackId, currentTime: time, duration: totalDuration, persistPosition, isPlaying: playing,
      });
    },
    [roomCode],
  );

  const notifyPlayerEnded = useCallback(() => {
    const trackId = trackIdRef.current;
    if (!trackId) return;
    pendingPlayback.current = { roomCode, trackId, kind: 'ended' };
    if (!joinedRef.current || !socketRef.current?.connected) return;
    socketRef.current.emit('player:state_change', {
      roomCode, trackId, state: 'ended', currentTime: 0, hostToken,
    });
  }, [roomCode, hostToken]);

  const notifyPlaybackError = useCallback(
    (trackTitle?: string) => {
      const trackId = trackIdRef.current;
      if (!trackId) return;
      pendingPlayback.current = { roomCode, trackId, trackTitle, kind: 'error' };
      if (!joinedRef.current || !socketRef.current?.connected) return;
      socketRef.current.emit('player:playback_error', { roomCode, trackId, trackTitle });
    },
    [roomCode],
  );

  const notifyPlayerState = useCallback(
    (state: 'playing' | 'paused', time: number) => {
      const trackId = trackIdRef.current;
      if (!trackId) return;
      playbackStateRef.current = { trackId, state, time };
      if (!joinedRef.current || !socketRef.current?.connected) return;
      socketRef.current.emit('player:state_change', {
        roomCode, trackId, state, currentTime: time, hostToken,
      });
    },
    [roomCode, hostToken],
  );

  const skipTrack = useCallback(() => {
    if (!joinedRef.current || !socketRef.current?.connected || !trackIdRef.current) return;
    socketRef.current.emit('player:skip', { roomCode, trackId: trackIdRef.current, hostToken });
  }, [roomCode, hostToken]);

  const sendRoomAction = (event: string, payload: object) => {
    if (!joinedRef.current || !socketRef.current?.connected) {
      toast.error(t('roomDisconnected'));
      return false;
    }
    socketRef.current.emit(event, { ...payload, roomCode });
    return true;
  };

  return {
    isConnected,
    roomState,
    joinError,
    playbackDevice,
    playbackCommand,
    issuedDisplayToken,
    keepDisplayPlayer: role === 'display' && !joinError && displayLeaseUntil > Date.now() &&
      playbackDevice?.socketId !== null && playbackDevice?.socketId === socketId,
    isPlaybackOwner: isConnected && (playbackDevice === undefined
      ? role === 'host'
      : playbackDevice?.socketId === socketId && playbackDevice !== null),
    controlPlayback: (state: PlaybackCommand['state']) => {
      if (trackIdRef.current) sendRoomAction('player:control', { trackId: trackIdRef.current, state });
    },
    settings: roomState?.settings ?? defaultRoomSettings,
    requests: roomState?.requests ?? [],
    skipVote,
    hasSkipVote: socketId !== undefined && skipVote.voters.includes(socketId),
    updateSettings: (settings: RoomSettings) => sendRoomAction('room:settings', { settings }),
    decideRequest: (queueItemId: string, approved: boolean) =>
      sendRoomAction('queue:decide_request', { queueItemId, approved }),
    voteSkip: () => {
      if (trackIdRef.current) sendRoomAction('player:vote_skip', { trackId: trackIdRef.current });
    },
    restorePlaylist: (tracks: Omit<AddQueueItemPayload, 'roomCode'>[]) =>
      sendRoomAction('queue:restore_playlist', { tracks }),
    queue,
    history,
    members,
    currentTrack,
    guestCount,
    isPlaying,
    currentTime,
    duration,
    addToQueue,
    removeFromQueue,
    reorderQueue,
    seekTrack,
    sendTimeUpdate,
    notifyPlayerEnded,
    notifyPlaybackError,
    notifyPlayerState,
    skipTrack,
  };
}
