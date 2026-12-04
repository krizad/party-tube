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
  let getQueue: jest.Mock;
  let getCurrentTrack: jest.Mock;
  let findRoom: jest.Mock;
  let writeCheckpoint: jest.Mock;

  beforeEach(async () => {
    advanceTrack = jest.fn().mockResolvedValue(null);
    skipTrack = jest.fn().mockResolvedValue(null);
    createSession = jest.fn();
    findRoom = jest.fn().mockResolvedValue(room);
    writeCheckpoint = jest.fn().mockResolvedValue({ count: 1 });
    emitToRoom = jest.fn();
    getQueue = jest.fn().mockResolvedValue([]);
    getCurrentTrack = jest.fn().mockResolvedValue(null);
    const module = await Test.createTestingModule({
      providers: [
        PartyGateway,
        {
          provide: PrismaService,
          useValue: {
            room: { findUnique: findRoom, updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            queueItem: { updateMany: writeCheckpoint },
            guestSession: { create: createSession, deleteMany: jest.fn() },
          },
        },
        {
          provide: QueueService,
          useValue: {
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

});
