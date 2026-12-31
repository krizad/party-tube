import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';
import { PartyGateway } from './party.gateway';

describe('PartyGateway room and playback state', () => {
  const room = { id: 'room-1', code: 'ABC123', hostToken: 'test-token', sessions: [] };
  let gateway: PartyGateway;
  let socket: Socket;
  let advanceTrack: jest.Mock;
  let skipTrack: jest.Mock;
  let createSession: jest.Mock;
  let emitToRoom: jest.Mock;
  let reorderQueue: jest.Mock;
  let shuffleQueue: jest.Mock;
  let clearQueue: jest.Mock;
  let restorePlaylist: jest.Mock;
  let getQueue: jest.Mock;
  let getCurrentTrack: jest.Mock;
  let findRoom: jest.Mock;
  let updateRoom: jest.Mock;
  let updateRoomRecord: jest.Mock;
  let writeCheckpoint: jest.Mock;

  beforeEach(async () => {
    advanceTrack = jest.fn().mockResolvedValue(null);
    skipTrack = jest.fn().mockResolvedValue(null);
    createSession = jest.fn();
    findRoom = jest.fn().mockResolvedValue(room);
    updateRoom = jest.fn().mockResolvedValue({ count: 1 });
    updateRoomRecord = jest.fn().mockResolvedValue({});
    writeCheckpoint = jest.fn().mockResolvedValue({ count: 1 });
    emitToRoom = jest.fn();
    reorderQueue = jest.fn();
    shuffleQueue = jest.fn().mockResolvedValue([]);
    clearQueue = jest.fn().mockResolvedValue(3);
    restorePlaylist = jest.fn().mockResolvedValue(2);
    getQueue = jest.fn().mockResolvedValue([]);
    getCurrentTrack = jest.fn().mockResolvedValue(null);
    const module = await Test.createTestingModule({
      providers: [
        PartyGateway,
        {
          provide: PrismaService,
          useValue: {
            room: { findUnique: findRoom, updateMany: updateRoom, update: updateRoomRecord },
            queueItem: { updateMany: writeCheckpoint },
            guestSession: { create: createSession, deleteMany: jest.fn() },
          },
        },
        {
          provide: QueueService,
          useValue: {
            decideRequest: jest.fn().mockRejectedValue(new NotFoundException()),
            reorderQueue,
            shuffleQueue,
            clearQueue,
            restorePlaylist,
            getCurrentTrack,
            getQueue,
            getHistory: jest.fn().mockResolvedValue([]),
            getNextTrack: advanceTrack,
            skipTrack,
          },
        },
      ],
    }).compile();

    gateway = module.get(PartyGateway);
    const roomChannel = { emit: emitToRoom };
    gateway.server = { to: jest.fn().mockReturnValue(roomChannel) } as unknown as Server;
    socket = {
      id: 'socket-1',
      connected: true,
      join: jest.fn(),
      emit: jest.fn(),
      to: jest.fn().mockReturnValue(roomChannel),
    } as unknown as Socket;
  });

  it('refreshes the queue when another moderator already handled a request', async () => {
    await gateway.handleJoinRoom(socket, { roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken });
    emitToRoom.mockClear();
    await gateway.handleRequestDecision(socket, { roomCode: room.code, queueItemId: 'handled', approved: true });
    expect(emitToRoom).toHaveBeenCalledWith('room:state', expect.objectContaining({ requests: [] }));
    expect(socket.emit).not.toHaveBeenCalledWith('error:message', expect.anything());
  });

  it('does not overwrite a new queue with an older concurrent read', async () => {
    let resolveOld!: (value: unknown[]) => void;
    getQueue.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }));
    const older = gateway['broadcastRoomState'](room.code);
    await gateway['broadcastRoomState'](room.code);
    resolveOld([{ id: 'old', status: 'REQUESTED' }]);
    await older;
    const states = emitToRoom.mock.calls.filter(([event]) => event === 'room:state');
    expect(states).toHaveLength(1);
    expect(states[0][1].requests).toEqual([]);
  });

  it('keeps requester identity through renames and never publishes the guest key', async () => {
    const join = async (nickname: string, guestKey: string) => {
      socket.emit = jest.fn();
      await gateway.handleJoinRoom(socket, { roomCode: room.code, role: 'guest', nickname, guestKey });
      const state = (socket.emit as jest.Mock).mock.calls.find(([event]) => event === 'room:state')[1];
      expect(JSON.stringify(state)).not.toContain(guestKey);
      await gateway.handleDisconnect(socket);
      return state.members[0].requesterId;
    };
    const id = await join('Bob', 'a'.repeat(48));
    expect(id).toHaveLength(64);
    expect(await join('New name', 'a'.repeat(48))).toBe(id);
    expect(await join('Bob', 'b'.repeat(48))).not.toBe(id);
  });

  it('only allows an appointed co-host to reorder and honors revocation', async () => {
    const guest = { ...socket, id: 'other', emit: jest.fn() } as unknown as Socket;
    await gateway.handleJoinRoom(socket, { roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken });
    await gateway.handleJoinRoom(guest, { roomCode: room.code, nickname: 'Guest', role: 'guest' });
    const target = { roomCode: room.code, socketId: guest.id, enabled: true };
    const reorder = () => gateway.handleReorderQueue(guest, {
      roomCode: room.code, sourceIndex: 1, destinationIndex: 0, hostToken: '',
    });
    gateway.handleCoHost(guest, target);
    await reorder();
    expect(reorderQueue).not.toHaveBeenCalled();
    gateway.handleCoHost(socket, target);
    await reorder();
    expect(reorderQueue).toHaveBeenCalledWith(room.id, 1, 0);
    gateway.handleCoHost(socket, { ...target, enabled: false });
    await reorder();
    expect(reorderQueue).toHaveBeenCalledTimes(1);
    gateway.handleQr(guest, { roomCode: room.code });
    expect(emitToRoom).not.toHaveBeenCalledWith('room:show_qr');
  });

  it('limits reaction bursts to one per guest', async () => {
    await gateway.handleJoinRoom(socket, { roomCode: room.code, nickname: 'Bob', role: 'guest' });
    emitToRoom.mockClear();
    gateway.handleReaction(socket, { roomCode: room.code, emoji: '👏' });
    gateway.handleReaction(socket, { roomCode: room.code, emoji: '🔥' });
    expect(emitToRoom).toHaveBeenCalledTimes(1);
    expect(emitToRoom).toHaveBeenCalledWith('room:reaction', '👏');
  });

  it('requires a token when joining as the host', async () => {
    await gateway.handleJoinRoom(socket, { roomCode: room.code, nickname: 'Host', role: 'host' });

    expect(socket.join).not.toHaveBeenCalled();
    expect(socket.emit).toHaveBeenCalledWith(
      'error:message',
      expect.objectContaining({ code: 'UNAUTHORIZED_HOST' }),
    );
  });

  it('accepts playback notifications from the authenticated host', async () => {
    await gateway.handleJoinRoom(socket, {
      roomCode: room.code,
      nickname: 'Host',
      role: 'host',
      hostToken: room.hostToken,
    });
    await gateway.handlePlayerStateChange(socket, {
      roomCode: room.code,
      state: 'ended',
      currentTime: 0,
    });
    await gateway.handlePlaybackError(socket, { roomCode: room.code });

    expect(advanceTrack).toHaveBeenCalledWith(room.id, undefined);
    expect(skipTrack).toHaveBeenCalledWith(room.id, undefined);
  });

  it('reports repeated media failures separately from embed restrictions', async () => {
    await gateway.handleJoinRoom(socket, { roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken });
    await gateway.handlePlaybackError(socket, { roomCode: room.code, trackId: 'interrupted', interrupted: true });
    expect(skipTrack).toHaveBeenCalledWith(room.id, 'interrupted');
    expect(emitToRoom).toHaveBeenCalledWith('error:message', expect.objectContaining({ code: 'PLAYBACK_INTERRUPTED' }));
  });

  it('rejects playback notifications from a guest', async () => {
    await gateway.handleJoinRoom(socket, { roomCode: room.code, nickname: 'Guest', role: 'guest' });
    await gateway.handlePlayerStateChange(socket, {
      roomCode: room.code,
      state: 'ended',
      currentTime: 0,
    });
    await gateway.handlePlaybackError(socket, { roomCode: room.code });

    expect(advanceTrack).not.toHaveBeenCalled();
    expect(skipTrack).not.toHaveBeenCalled();
  });
  it('records one session when the same socket joins twice', async () => {
    const join = { roomCode: room.code, nickname: 'Guest', role: 'guest' as const };
    await Promise.all([gateway.handleJoinRoom(socket, join), gateway.handleJoinRoom(socket, join)]);
    await gateway.handleJoinRoom(socket, join);

    expect(createSession).toHaveBeenCalledTimes(1);
    expect(socket.emit).toHaveBeenLastCalledWith('room:state', expect.objectContaining({ guestCount: 1 }));
  });

  it('includes the paused position in the state sent to a new guest', async () => {
    const track = { id: 'playing', status: 'PLAYING', durationSeconds: 120 };
    getQueue.mockResolvedValue([track]);
    getCurrentTrack.mockResolvedValue(track);
    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    await gateway.handlePlayerStateChange(socket, {
      roomCode: room.code, trackId: track.id, state: 'paused', currentTime: 42,
    });

    const guest = { id: 'guest', connected: true, join: jest.fn(), emit: jest.fn() } as unknown as Socket;
    await gateway.handleJoinRoom(guest, { roomCode: room.code, nickname: 'Guest', role: 'guest' });

    expect(guest.emit).toHaveBeenCalledWith('room:state', expect.objectContaining({
      currentTrack: track, currentTime: 42, duration: 120, isPlaying: false, guestCount: 2,
    }));
  });

  it('does not announce a track change for a superseded playback event', async () => {
    advanceTrack.mockResolvedValue(undefined);
    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    await gateway.handlePlayerStateChange(socket, {
      roomCode: room.code, trackId: 'old-track', state: 'ended', currentTime: 0,
    });

    expect(advanceTrack).toHaveBeenCalledWith(room.id, 'old-track');
    expect(emitToRoom).not.toHaveBeenCalledWith('track:now_playing', expect.anything());
  });

  it('waits for Host confirmation in host voting mode', async () => {
    findRoom.mockResolvedValue({ ...room, skipMode: 'host', skipThreshold: 1 });
    const track = { id: 'playing', status: 'PLAYING', durationSeconds: 120 };
    getQueue.mockResolvedValue([track]);
    getCurrentTrack.mockResolvedValue(track);
    await gateway.handleJoinRoom(socket, { roomCode: room.code, nickname: 'Guest', role: 'guest' });
    await gateway.handleSkipVote(socket, { roomCode: room.code, trackId: track.id });

    expect(emitToRoom).toHaveBeenCalledWith('player:skip_votes', { trackId: track.id, voters: [socket.id] });
    expect(advanceTrack).not.toHaveBeenCalled();

    await gateway.handleSkipVote(socket, { roomCode: room.code, trackId: track.id });
    expect(emitToRoom).toHaveBeenLastCalledWith('player:skip_votes', { trackId: track.id, voters: [] });
  });

  it('hands playback to the TV while keeping the Host as the remote controller', async () => {
    const track = { id: 'playing', status: 'PLAYING', durationSeconds: 120 };
    getQueue.mockResolvedValue([track]);
    getCurrentTrack.mockResolvedValue(track);
    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    await gateway.handlePlayerStateChange(socket, {
      roomCode: room.code, trackId: track.id, state: 'paused', currentTime: 42,
    });
    const displayToken = (socket.emit as jest.Mock).mock.calls.find(([event]) => event === 'host:display_token')?.[1];
    expect(typeof displayToken).toBe('string');
    expect(displayToken).not.toBe(room.hostToken);

    const tv = {
      id: 'tv', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    await gateway.handleJoinRoom(tv, { roomCode: room.code, nickname: 'TV', role: 'display', displayToken });
    expect(tv.emit).toHaveBeenCalledWith('room:state', expect.objectContaining({
      playbackDevice: expect.objectContaining({
        socketId: 'tv', role: 'display', checkpoint: { trackId: track.id, isPlaying: false, currentTime: 42 },
      }),
    }));
    expect(tv.emit).not.toHaveBeenCalledWith('host:display_token', expect.anything());

    gateway.handlePlayerControl(socket, { roomCode: room.code, trackId: track.id, state: 'playing' });
    expect(gateway.server.to).toHaveBeenCalledWith('tv');
    expect(emitToRoom).toHaveBeenCalledWith('player:control_command', { trackId: track.id, state: 'playing' });

    await gateway.handlePlayerStateChange(socket, { roomCode: room.code, trackId: track.id, state: 'ended', currentTime: 0 });
    expect(advanceTrack).not.toHaveBeenCalled();
    await gateway.handlePlayerStateChange(tv, { roomCode: room.code, trackId: track.id, state: 'ended', currentTime: 0 });
    expect(advanceTrack).toHaveBeenCalledWith(room.id, track.id);
  });

  it('requires a separate TV link to join as a display', async () => {
    await gateway.handleJoinRoom(socket, { roomCode: room.code, nickname: 'TV', role: 'display', displayToken: room.hostToken });
    expect(socket.join).not.toHaveBeenCalled();
    expect(socket.emit).toHaveBeenCalledWith('error:message', expect.objectContaining({ code: 'UNAUTHORIZED_DISPLAY' }));
  });

  it('loads a saved paused checkpoint and reserves the TV after startup', async () => {
    const track = { id: 'playing', status: 'PLAYING', durationSeconds: 120, playbackPosition: 42, playbackPaused: true };
    findRoom.mockResolvedValue({
      ...room, displaySessionId: 'persisted-tv', displayLeaseUntil: new Date(Date.now() + 30_000),
    });
    getQueue.mockResolvedValue([track]);
    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    expect(socket.emit).toHaveBeenCalledWith('room:state', expect.objectContaining({
      currentTime: 42,
      isPlaying: false,
      playbackDevice: { socketId: null, role: 'display', checkpoint: { trackId: track.id, currentTime: 42, isPlaying: false } },
    }));
  });

  it('throttles progress writes and immediately saves a seek for the same queue entry', async () => {
    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    const progress = { roomCode: room.code, trackId: 'playing', duration: 120, isPlaying: false };
    await gateway.handlePlayerTimeUpdate(socket, { ...progress, currentTime: 10 });
    await gateway.handlePlayerTimeUpdate(socket, { ...progress, currentTime: 11 });
    await gateway.handlePlayerTimeUpdate(socket, { ...progress, currentTime: 42, persistPosition: true });
    expect(writeCheckpoint).toHaveBeenCalledTimes(2);
    expect(writeCheckpoint).toHaveBeenLastCalledWith({
      where: { id: 'playing', room: { code: room.code }, status: 'PLAYING' },
      data: { playbackPosition: 42, playbackPaused: true },
    });
  });

  it('pairs a waiting TV display with a host room using a one-time pairing code', async () => {
    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    const hostDisplayToken = (socket.emit as jest.Mock).mock.calls.find(([event]) => event === 'host:display_token')?.[1];

    const tv = {
      id: 'tv-waiting', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    const registered = gateway.handleRegisterTvPair(tv);
    expect(registered.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(tv.emit).toHaveBeenCalledWith('tv:pair_code', registered);

    const result = await gateway.handleHostPairTv(socket, {
      roomCode: room.code,
      pairCode: ` ${registered.code.slice(0, 3)}-${registered.code.slice(3)} `,
    });
    expect(result).toEqual({ ok: true });
    expect(gateway.server.to).toHaveBeenCalledWith('tv-waiting');
    expect(emitToRoom).toHaveBeenCalledWith('tv:paired', {
      roomCode: room.code,
      displayToken: hostDisplayToken,
      title: undefined,
    });

    const replay = await gateway.handleHostPairTv(socket, {
      roomCode: room.code,
      pairCode: registered.code,
    });
    expect(replay).toEqual({ ok: false, error: 'INVALID_PAIR_CODE' });
  });

  it('rejects TV pairing from non-hosts and clears codes on TV disconnect', async () => {
    const tv = {
      id: 'tv-temp', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    const registered = gateway.handleRegisterTvPair(tv);

    const unauthorized = await gateway.handleHostPairTv(socket, {
      roomCode: room.code,
      pairCode: registered.code,
    });
    expect(unauthorized).toEqual({ ok: false, error: 'UNAUTHORIZED_HOST' });

    await gateway.handleDisconnect(tv);
    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    const afterDisconnect = await gateway.handleHostPairTv(socket, {
      roomCode: room.code,
      pairCode: registered.code,
    });
    expect(afterDisconnect).toEqual({ ok: false, error: 'INVALID_PAIR_CODE' });
  });

  it('fans out playback controls to multiple TV displays and fails over when primary TV disconnects', async () => {
    const track = { id: 'playing', status: 'PLAYING', durationSeconds: 120 };
    getQueue.mockResolvedValue([track]);
    getCurrentTrack.mockResolvedValue(track);

    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    const displayToken = (socket.emit as jest.Mock).mock.calls.find(([event]) => event === 'host:display_token')?.[1];

    const tv1 = {
      id: 'tv-1', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    const tv2 = {
      id: 'tv-2', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;

    await gateway.handleJoinRoom(tv1, { roomCode: room.code, nickname: 'TV', role: 'display', displayToken, displaySessionId: 'session-tv-1' });
    await gateway.handleJoinRoom(tv2, { roomCode: room.code, nickname: 'TV', role: 'display', displayToken, displaySessionId: 'session-tv-2' });

    (gateway.server.to as jest.Mock).mockClear();
    gateway.handlePlayerControl(socket, { roomCode: room.code, trackId: track.id, state: 'paused' });
    expect(gateway.server.to).toHaveBeenCalledWith('tv-1');
    expect(gateway.server.to).toHaveBeenCalledWith('tv-2');

    // Only primary TV (tv-1) can advance the queue while connected
    await gateway.handlePlayerStateChange(tv2, { roomCode: room.code, trackId: track.id, state: 'ended', currentTime: 0 });
    expect(advanceTrack).not.toHaveBeenCalled();

    // When tv-1 disconnects, tv-2 automatically takes over playback ownership
    await gateway.handleDisconnect(tv1);
    await gateway.handlePlayerStateChange(tv2, { roomCode: room.code, trackId: track.id, state: 'ended', currentTime: 0 });
    expect(advanceTrack).toHaveBeenCalledWith(room.id, track.id);
  });

  it('allows guests to queue an entire playlist and respects guestApproval mode', async () => {
    const tracks = [
      { roomCode: room.code, videoId: '2dSGCzeuPlA', title: 'Song 1', thumbnailUrl: '', channelTitle: 'A', durationSeconds: 200, addedBy: 'Mint' },
      { roomCode: room.code, videoId: 'K4DyBUG242c', title: 'Song 2', thumbnailUrl: '', channelTitle: 'B', durationSeconds: 210, addedBy: 'Mint' },
    ];
    await gateway.handleJoinRoom(socket, { roomCode: room.code, nickname: 'Mint', role: 'guest' });

    await gateway.handlePlaylistRestore(socket, { roomCode: room.code, tracks });
    expect(restorePlaylist).toHaveBeenCalledWith(
      room.id,
      expect.arrayContaining([expect.objectContaining({ videoId: '2dSGCzeuPlA' })]),
      undefined,
      expect.objectContaining({ addedBy: 'Mint', status: 'PENDING' }),
    );
    expect(socket.emit).toHaveBeenCalledWith('queue:playlist_restored', { count: 2, requested: false });
    expect(advanceTrack).toHaveBeenCalledWith(room.id, null);

    advanceTrack.mockClear();
    findRoom.mockResolvedValue({ ...room, guestApproval: true });
    await gateway.handlePlaylistRestore(socket, { roomCode: room.code, tracks });
    expect(restorePlaylist).toHaveBeenLastCalledWith(
      room.id,
      expect.anything(),
      undefined,
      expect.objectContaining({ addedBy: 'Mint', status: 'REQUESTED' }),
    );
    expect(socket.emit).toHaveBeenLastCalledWith('queue:playlist_restored', { count: 2, requested: true });
    expect(advanceTrack).not.toHaveBeenCalled();
  });

  it('transfers host ownership to a connected guest without rotating room.hostToken or targeting displays', async () => {
    const guest = {
      id: 'guest-1', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    const tv = {
      id: 'tv-1', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;

    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    const displayToken = (socket.emit as jest.Mock).mock.calls.find(([event]) => event === 'host:display_token')?.[1];
    await gateway.handleJoinRoom(guest, { roomCode: room.code, nickname: 'Mint', role: 'guest' });
    await gateway.handleJoinRoom(tv, { roomCode: room.code, nickname: 'TV', role: 'display', displayToken, displaySessionId: 'session-tv-1' });

    // Rejects non-host callers
    await gateway.handleTransferHost(guest, { roomCode: room.code, socketId: socket.id });
    expect(guest.emit).toHaveBeenCalledWith('error:message', expect.objectContaining({ code: 'UNAUTHORIZED_HOST' }));

    // Ignores attempts to transfer host to a TV display
    (gateway.server.to as jest.Mock).mockClear();
    await gateway.handleTransferHost(socket, { roomCode: room.code, socketId: tv.id });
    expect(emitToRoom).not.toHaveBeenCalledWith('room:host_transferred', expect.anything());

    // Transfers host to the connected guest
    (gateway.server.to as jest.Mock).mockClear();
    emitToRoom.mockClear();
    await gateway.handleTransferHost(socket, { roomCode: room.code, socketId: guest.id });
    expect(gateway.server.to).toHaveBeenCalledWith(guest.id);
    expect(emitToRoom).toHaveBeenCalledWith('room:host_transferred', {
      roomCode: room.code,
      hostToken: room.hostToken,
      to: 'Mint',
    });
    expect(gateway.server.to).toHaveBeenCalledWith(socket.id);
    expect(emitToRoom).toHaveBeenCalledWith('room:host_demoted', {
      roomCode: room.code,
      to: 'Mint',
    });
    expect(emitToRoom).toHaveBeenCalledWith(
      'room:members',
      expect.arrayContaining([
        expect.objectContaining({ socketId: socket.id, role: 'guest', isHost: false }),
      ]),
    );

    // Demoted host can no longer run host-only actions
    (socket.emit as jest.Mock).mockClear();
    gateway.handleQr(socket, { roomCode: room.code });
    expect(socket.emit).toHaveBeenCalledWith('error:message', expect.objectContaining({ code: 'UNAUTHORIZED_HOST' }));
  });

  it('replays pending host transfer when the target guest reconnects and clears it once host joins', async () => {
    const guestKey = 'a'.repeat(48);
    const guest = {
      id: 'guest-1', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    const guestRejoined = {
      id: 'guest-2', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    const newHost = {
      id: 'host-2', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    const guestAfterClear = {
      id: 'guest-3', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;

    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    await gateway.handleJoinRoom(guest, { roomCode: room.code, nickname: 'Mint', role: 'guest', guestKey });

    await gateway.handleTransferHost(socket, { roomCode: room.code, socketId: guest.id });
    await gateway.handleDisconnect(guest);
    await gateway.handleDisconnect(socket);

    // Target guest reconnects before completing promotion -> replay event
    await gateway.handleJoinRoom(guestRejoined, { roomCode: room.code, nickname: 'Mint', role: 'guest', guestKey });
    expect(guestRejoined.emit).toHaveBeenCalledWith('room:host_transferred', {
      roomCode: room.code,
      hostToken: room.hostToken,
      to: 'Mint',
    });

    // Once the new host joins with hostToken, pending transfer is cleared
    await gateway.handleJoinRoom(newHost, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    await gateway.handleJoinRoom(guestAfterClear, { roomCode: room.code, nickname: 'Mint', role: 'guest', guestKey });
    expect(guestAfterClear.emit).not.toHaveBeenCalledWith('room:host_transferred', expect.anything());
  });

  it('auto-promotes the first guest when a TV display is connected and never makes the TV host', async () => {
    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'TempHost', role: 'host', hostToken: room.hostToken,
    });
    const displayToken = (socket.emit as jest.Mock).mock.calls.find(([event]) => event === 'host:display_token')?.[1];
    await gateway.handleDisconnect(socket);

    // Case A: TV connects first, then two guests join -> only the first guest becomes host
    const tv1 = {
      id: 'tv-auto-1', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    const guest1 = {
      id: 'guest-auto-1', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    const guest2 = {
      id: 'guest-auto-2', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;

    await gateway.handleJoinRoom(tv1, { roomCode: room.code, nickname: 'TV', role: 'display', displayToken, displaySessionId: 'session-auto-1' });
    expect(tv1.emit).not.toHaveBeenCalledWith('room:host_transferred', expect.anything());
    const stateAfterTv = (tv1.emit as jest.Mock).mock.calls.find(([event]) => event === 'room:state')?.[1];
    expect(stateAfterTv?.members).toEqual(
      expect.arrayContaining([expect.objectContaining({ socketId: tv1.id, role: 'display', isHost: false })]),
    );

    await gateway.handleJoinRoom(guest1, { roomCode: room.code, nickname: 'Beam', role: 'guest', guestKey: 'b'.repeat(48) });
    expect(guest1.emit).toHaveBeenCalledWith('room:host_transferred', {
      roomCode: room.code,
      hostToken: room.hostToken,
      to: 'Beam',
    });

    await gateway.handleJoinRoom(guest2, { roomCode: room.code, nickname: 'Palm', role: 'guest', guestKey: 'c'.repeat(48) });
    expect(guest2.emit).not.toHaveBeenCalledWith('room:host_transferred', expect.anything());

    // Case B: Guest is already in a hostless room when TV connects -> earliest guest is promoted
    await gateway.handleDisconnect(guest1);
    await gateway.handleDisconnect(guest2);
    await gateway.handleDisconnect(tv1);
    // Clear previous pending transfer by briefly joining with host then leaving
    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'TempHost', role: 'host', hostToken: room.hostToken,
    });
    await gateway.handleDisconnect(socket);

    const earlyGuest = {
      id: 'guest-early', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    const tv2 = {
      id: 'tv-auto-2', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;

    await gateway.handleJoinRoom(earlyGuest, { roomCode: room.code, nickname: 'Top', role: 'guest', guestKey: 'd'.repeat(48) });
    expect(earlyGuest.emit).not.toHaveBeenCalledWith('room:host_transferred', expect.anything());

    (gateway.server.to as jest.Mock).mockClear();
    emitToRoom.mockClear();
    await gateway.handleJoinRoom(tv2, { roomCode: room.code, nickname: 'TV', role: 'display', displayToken, displaySessionId: 'session-auto-2' });
    expect(tv2.emit).not.toHaveBeenCalledWith('room:host_transferred', expect.anything());
    expect(gateway.server.to).toHaveBeenCalledWith(earlyGuest.id);
    expect(emitToRoom).toHaveBeenCalledWith('room:host_transferred', {
      roomCode: room.code,
      hostToken: room.hostToken,
      to: 'Top',
    });
  });

  it('clears the TV screen to idle when the last song ends and lets a replacement TV take over the DB lease immediately', async () => {
    const track = { id: 'last-track', status: 'PLAYING', durationSeconds: 120 };
    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    const displayToken = (socket.emit as jest.Mock).mock.calls.find(([event]) => event === 'host:display_token')?.[1];

    // Simulate a previous disconnected TV session still holding a DB lease.
    findRoom.mockResolvedValue({
      ...room,
      displaySessionId: 'old-dead-tv',
      displayLeaseUntil: new Date(Date.now() + 45_000),
    });
    updateRoom.mockResolvedValue({ count: 1 });
    const replacementTv = {
      id: 'tv-replacement', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    await gateway.handleJoinRoom(replacementTv, {
      roomCode: room.code, nickname: 'TV', role: 'display', displayToken, displaySessionId: 'new-tv-session',
    });

    expect(updateRoom).toHaveBeenCalledWith(expect.objectContaining({
      where: { code: room.code },
      data: expect.objectContaining({ displaySessionId: 'new-tv-session' }),
    }));
    expect(replacementTv.emit).toHaveBeenCalledWith('player:display_lease', expect.objectContaining({
      validForMs: expect.any(Number),
    }));

    // When the last song ends with no next track, TV receives track: null and room:state with currentTrack: null.
    getQueue.mockResolvedValueOnce([]);
    advanceTrack.mockResolvedValueOnce(null);
    emitToRoom.mockClear();
    await gateway.handlePlayerStateChange(replacementTv, {
      roomCode: room.code, trackId: track.id, state: 'ended', currentTime: 0,
    });

    expect(advanceTrack).toHaveBeenCalledWith(room.id, track.id);
    expect(emitToRoom).toHaveBeenCalledWith('track:now_playing', expect.objectContaining({
      track: null,
      isPlaying: false,
    }));
    expect(emitToRoom).toHaveBeenCalledWith('room:state', expect.objectContaining({
      currentTrack: null,
      isPlaying: false,
    }));
  });

  it('handles queue:shuffle and queue:clear with role and fairQueue guards', async () => {
    const guest = {
      id: 'guest-sc', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;

    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    await gateway.handleJoinRoom(guest, { roomCode: room.code, nickname: 'Mint', role: 'guest' });

    // Regular guest rejected
    await gateway.handleShuffleQueue(guest, { roomCode: room.code });
    await gateway.handleClearQueue(guest, { roomCode: room.code });
    expect(shuffleQueue).not.toHaveBeenCalled();
    expect(clearQueue).not.toHaveBeenCalled();

    // Host shuffle skipped when fairQueue is enabled
    findRoom.mockResolvedValueOnce({ ...room, fairQueue: true });
    await gateway.handleShuffleQueue(socket, { roomCode: room.code });
    expect(shuffleQueue).not.toHaveBeenCalled();

    // Host shuffle succeeds when fairQueue is disabled
    findRoom.mockResolvedValue({ ...room, fairQueue: false });
    await gateway.handleShuffleQueue(socket, { roomCode: room.code });
    expect(shuffleQueue).toHaveBeenCalledWith(room.id);

    // Host clear succeeds and emits queue:cleared
    await gateway.handleClearQueue(socket, { roomCode: room.code });
    expect(clearQueue).toHaveBeenCalledWith(room.id);
    expect(socket.emit).toHaveBeenCalledWith('queue:cleared', { count: 3 });

    // Co-host is also allowed
    gateway.handleCoHost(socket, { roomCode: room.code, socketId: guest.id, enabled: true });
    shuffleQueue.mockClear();
    clearQueue.mockClear();
    await gateway.handleShuffleQueue(guest, { roomCode: room.code });
    await gateway.handleClearQueue(guest, { roomCode: room.code });
    expect(shuffleQueue).toHaveBeenCalledWith(room.id);
    expect(clearQueue).toHaveBeenCalledWith(room.id);
  });

  it('updates room title via room:settings and allows primary TV display to control overlay, QR, hideVideo, and skip', async () => {
    const guest = {
      id: 'guest-ctrl', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;
    const tv = {
      id: 'tv-ctrl', connected: true, join: jest.fn(), emit: jest.fn(),
      to: jest.fn().mockReturnValue({ emit: emitToRoom }),
    } as unknown as Socket;

    await gateway.handleJoinRoom(socket, {
      roomCode: room.code, nickname: 'Host', role: 'host', hostToken: room.hostToken,
    });
    const displayToken = (socket.emit as jest.Mock).mock.calls.find(([event]) => event === 'host:display_token')?.[1];
    await gateway.handleJoinRoom(guest, { roomCode: room.code, nickname: 'Mint', role: 'guest' });
    await gateway.handleJoinRoom(tv, { roomCode: room.code, nickname: 'TV', role: 'display', displayToken, displaySessionId: 'session-ctrl-tv' });

    // Host updates settings + room title
    await gateway.handleSettings(socket, {
      roomCode: room.code,
      title: '  New Year Party  ',
      settings: {
        fairQueue: false, unlimitedQueue: true, guestApproval: false, guestSeek: false,
        karaoke: false, hideVideo: false, skipIntro: true, endApplause: true,
        skipMode: 'off', skipThreshold: 2,
      },
    });
    expect(updateRoomRecord).toHaveBeenCalledWith(expect.objectContaining({
      where: { code: room.code },
      data: expect.objectContaining({ title: 'New Year Party', unlimitedQueue: true }),
    }));

    // Regular guest rejected from TV queue overlay & hideVideo toggle
    emitToRoom.mockClear();
    updateRoomRecord.mockClear();
    gateway.handleTvQueue(guest, { roomCode: room.code, visible: true });
    await gateway.handleTvToggleHideVideo(guest, { roomCode: room.code });
    expect(emitToRoom).not.toHaveBeenCalledWith('room:tv_queue', expect.anything());
    expect(updateRoomRecord).not.toHaveBeenCalled();

    // Primary TV display allowed to show QR, toggle queue overlay, toggle hideVideo, and skip
    gateway.handleQr(tv, { roomCode: room.code });
    expect(emitToRoom).toHaveBeenCalledWith('room:show_qr');

    gateway.handleTvQueue(tv, { roomCode: room.code, visible: true });
    expect(emitToRoom).toHaveBeenCalledWith('room:tv_queue', { visible: true });

    findRoom.mockResolvedValue({ ...room, hideVideo: false });
    await gateway.handleTvToggleHideVideo(tv, { roomCode: room.code });
    expect(updateRoomRecord).toHaveBeenCalledWith({
      where: { code: room.code },
      data: { hideVideo: true },
    });

    advanceTrack.mockClear();
    await gateway.handlePlayerSkip(tv, { roomCode: room.code, trackId: 'playing' });
    expect(skipTrack).toHaveBeenCalledWith(room.id, 'playing');
  });

});
