'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  QueueItem,
  RoomMember,
  RoomState,
  AddQueueItemPayload,
  HostPairTvAck,
  PartyRecap,
  ParticipantRole,
  PlaybackDevice,
  PlaybackCommand,
} from '@partytube/shared-types';
import { defaultRoomSettings, type RoomSettings, type SkipVote } from '@partytube/shared-types';
import { guestKey, rememberRoom } from '@/lib/party';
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
  onHostTransferred?: (data: { roomCode: string; hostToken: string; to?: string }) => void;
  onHostDemoted?: (data: { roomCode: string; to: string }) => void;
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
  onHostTransferred,
  onHostDemoted,
}: UsePartySocketProps) {
  const { t } = useTranslation();
  const [reaction, setReaction] = useState<{ emoji: string; id: number }>();
  const [showTvQr, setShowTvQr] = useState(false);
  const [showTvQueue, setShowTvQueue] = useState(false);
  const [testApplauseId, setTestApplauseId] = useState(0);
  const [declined, setDeclined] = useState<{ title: string; videoId: string }>();
  const socketRef = useRef<Socket | null>(null);
  const joinedRef = useRef(false);
  const trackIdRef = useRef<string | null>(null);
  const playbackStateRef = useRef<{ trackId: string; state: 'playing' | 'paused'; time: number } | null>(null);
  const pendingPlayback = useRef<{ roomCode: string; trackId: string; trackTitle?: string; interrupted?: boolean; kind: 'ended' | 'error' } | null>(null);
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

  const onHostTransferredRef = useRef(onHostTransferred);
  onHostTransferredRef.current = onHostTransferred;

  const onHostDemotedRef = useRef(onHostDemoted);
  onHostDemotedRef.current = onHostDemoted;

  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (!roomCode || !nickname) return;

    // Default socket.io transports (polling -> websocket upgrade). The old
    // polling-only workaround for Plesk is gone: Traefik on Dokploy proxies
    // websocket upgrades natively.
    const socket: Socket = io(WS_URL, {
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
    });

    socketRef.current = socket;
    // A suspended phone can retain a stale socket well past the offline event.
    const offline = () => socket.disconnect();
    const online = () => { if (!socket.connected) socket.connect(); };
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    if (!navigator.onLine) offline();

    let retryJoin: ReturnType<typeof setTimeout> | undefined;
    let qrTimer: ReturnType<typeof setTimeout>;
    const key = role === 'guest' ? guestKey(roomCode) : undefined;
    const joinRoom = () => {
      socket.emit('room:join', { roomCode, nickname, role, hostToken, displayToken, displaySessionId, guestKey: key });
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
      if (rejoining && role !== 'display') {
        rememberRoom({ code: roomCode, title: state.title || roomCode, host: role === 'host' });
      }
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
          socket.emit('player:playback_error', { roomCode, trackId, trackTitle: pending.trackTitle, interrupted: pending.interrupted });
        }
      } else if (ownsPlayback && rejoining && playbackStateRef.current?.trackId === trackId) {
        const { state, time } = playbackStateRef.current;
        setCurrentTime(time);
        setIsPlaying(state === 'playing');
        socket.emit('player:state_change', { roomCode, trackId, state, currentTime: time, hostToken });
      }
    });

    socket.on('room:reaction', (emoji: string) => setReaction({ emoji, id: Date.now() }));
    socket.on('room:show_qr', () => {
      clearTimeout(qrTimer);
      setShowTvQr(true);
      qrTimer = setTimeout(() => setShowTvQr(false), 15000);
    });
    socket.on('room:tv_queue', (data?: { visible?: boolean }) => {
      setShowTvQueue((prev) => (typeof data?.visible === 'boolean' ? data.visible : !prev));
    });
    socket.on('player:test_applause', () => {
      setTestApplauseId(Date.now());
    });
    socket.on('queue:decision', (result: { title: string; videoId: string; approved: boolean }) => {
      if (result.approved) toast.success(tRef.current('approved', { title: result.title }));
      else {
        setDeclined(result);
        toast.info(tRef.current('declined', { title: result.title }));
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

    socket.on('room:host_transferred', (data: { roomCode: string; hostToken: string; to?: string }) => {
      onHostTransferredRef.current?.(data);
    });

    socket.on('room:host_demoted', (data: { roomCode: string; to: string }) => {
      onHostDemotedRef.current?.(data);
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
    });

    socket.on('toast:host_added', (data: { title: string }) => {
      if (role !== 'guest') return;
      toast.info(tRef.current('hostAddedToast', { title: data.title }));
    });

    socket.on('guest:joined', (data: { nickname: string; guestCount: number; members?: RoomMember[] }) => {
      setGuestCount(data.guestCount);
      if (data.members) setMembers(data.members);
      if (role === 'host' && data.nickname && !data.members?.some((member) => member.socketId === socket.id && member.nickname === data.nickname)) {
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
      if (role === 'guest' && requested) return;
      toast.success(tRef.current(requested ? 'songRequested' : 'songAddedToast', { title }));
    });

    socket.on('queue:playlist_restored', ({ count, requested }: { count: number; requested?: boolean }) => {
      if (count <= 0) {
        toast.info(tRef.current('playlistAlreadyQueued'));
      } else {
        toast.success(tRef.current(requested ? 'playlistRequested' : 'playlistRestored', { count }));
      }
    });

    socket.on('queue:removed', ({ id, title }: { id: string; title: string }) => {
      toast.info(tRef.current('itemRemovedToast'), {
        id: 'undo-' + roomCode, description: title, duration: 8000,
        action: { label: tRef.current('undo'), onClick: () => {
          if (socket.connected && joinedRef.current) socket.emit('queue:undo', { roomCode, id });
          else toast.error(tRef.current('undoFail'));
        } },
      });
    });

    socket.on('queue:cleared', ({ count }: { count: number }) => {
      if (count > 0) toast.info(tRef.current('queueClearedToast', { count }));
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
      if (!joinedRef.current) return;
      const message = err.code === 'PLAYBACK_INTERRUPTED' ? 'mediaSkipped'
        : err.code === 'UNEMBEDDABLE_VIDEO' ? 'unembeddableToast'
        : err.code === 'UNDO_ERROR' ? 'undoFail'
        : err.message?.includes('maximum quota') ? 'limit'
        : err.message?.includes('already in the queue') ? 'alreadyQueued' : 'failed';
      toast.error(tRef.current(message));
    });

    return () => {
      clearTimeout(retryJoin);
      clearInterval(heartbeat);
      clearTimeout(qrTimer);
      setIsConnected(false);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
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

  const getRecap = useCallback(async (): Promise<PartyRecap> => {
    const socket = socketRef.current;
    if (!socket?.connected || !joinedRef.current) throw new Error('offline');
    const data = await socket.timeout(8000).emitWithAck('room:recap', { roomCode });
    if (!data || data.error) throw new Error('recap');
    return data;
  }, [roomCode]);

  const pairTv = useCallback(async (pairCode: string): Promise<HostPairTvAck> => {
    const socket = socketRef.current;
    if (!socket?.connected || !joinedRef.current) {
      throw new Error('offline');
    }
    return await socket.timeout(8000).emitWithAck('host:pair_tv', { roomCode, pairCode }) as HostPairTvAck;
  }, [roomCode]);

  const addToQueue = useCallback(
    (track: Omit<AddQueueItemPayload, 'roomCode'>) => {
      if (!joinedRef.current || !socketRef.current?.connected) {
        toast.error(t('roomDisconnected'));
        return false;
      }
      setDeclined(prev => prev?.videoId === track.videoId ? undefined : prev);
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
      if (!joinedRef.current || !socketRef.current?.connected) return;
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
    (trackTitle?: string, interrupted = false) => {
      const trackId = trackIdRef.current;
      if (!trackId) return;
      pendingPlayback.current = { roomCode, trackId, trackTitle, interrupted, kind: 'error' };
      if (!joinedRef.current || !socketRef.current?.connected) return;
      socketRef.current.emit('player:playback_error', { roomCode, trackId, trackTitle, interrupted });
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
    me: members.find(member => member.socketId === socketId),
    reaction, showTvQr, showTvQueue, testApplauseId, declined, getRecap, pairTv,
    clearDeclined: () => setDeclined(undefined),
    sendReaction: (emoji: string) => sendRoomAction('room:reaction', { emoji }),
    showQrOnTv: () => sendRoomAction('room:show_qr', {}),
    toggleTvQueue: (visible?: boolean) => sendRoomAction('room:tv_queue', visible !== undefined ? { visible } : {}),
    toggleHideVideoFromTv: () => sendRoomAction('room:tv_toggle_hide_video', {}),
    testApplauseOnTv: () => sendRoomAction('player:test_applause', {}),
    setCoHost: (socketId: string, enabled: boolean) => sendRoomAction('room:cohost', { socketId, enabled }),
    transferHost: (socketId: string) => sendRoomAction('room:transfer_host', { socketId }),
    shuffleQueue: () => sendRoomAction('queue:shuffle', {}),
    clearQueue: () => sendRoomAction('queue:clear', {}),
    setAutoDj: (name: string, tracks: Omit<AddQueueItemPayload, 'roomCode'>[]) =>
      sendRoomAction('room:auto_dj', { name, tracks }),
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
    updateSettings: (settings: RoomSettings, title?: string) =>
      sendRoomAction('room:settings', title !== undefined ? { settings, title } : { settings }),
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
