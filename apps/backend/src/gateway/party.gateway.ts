import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { randomUUID, randomInt, createHmac, timingSafeEqual } from 'node:crypto';
import { Server, Socket } from 'socket.io';
import { HttpException, Logger, NotFoundException } from '@nestjs/common';
import { requesterKey, fairQueueOrder, QueueService } from '../queue/queue.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  AddQueueItemPayload,
  HostPairTvAck,
  HostPairTvPayload,
  JoinRoomPayload,
  PlayerSeekPayload,
  ParticipantRole,
  PlaybackDevice,
  PlaybackCommand,
  PlayerSkipPayload,
  PlayerStateChangePayload,
  PlayerTimeUpdatePayload,
  RemoveQueueItemPayload,
  ReorderQueuePayload,
  RoomMember,
  RoomSettings,
  SkipVote,
  TvPairCodePayload,
  reactions,
  defaultRoomSettings,
} from '@partytube/shared-types';

const DISPLAY_LEASE_MS = 60_000;
const CHECKPOINT_INTERVAL_MS = 8_000;
const TV_PAIR_TTL_MS = 10 * 60 * 1000;
const PAIR_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface PlaybackState {
  trackId?: string;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
}

@WebSocketGateway({
  cors: {
    origin: '*',
  },
  pingInterval: 20_000,
  pingTimeout: 60_000,
})
export class PartyGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(PartyGateway.name);
  private readonly dj = new Map<string, { name: string; tracks: AddQueueItemPayload[]; cursor: number; failures: number }>();
  private readonly removed = new Map<string, { item: Awaited<ReturnType<QueueService['removeTrack']>>; until: number }>();
  private socketRoomMap = new Map<string, { roomCode: string; nickname: string; role: ParticipantRole; displaySessionId?: string; lastReaction?: number; requesterId?: string }>();
  private readonly votes = new Map<string, { trackId: string; voters: Set<string> }>();
  private readonly pendingHostTransfers = new Map<string, { requesterId: string; until: number }>();
  private readonly pendingJoins = new Set<string>();
  private readonly playback = new Map<string, PlaybackState>();
  private readonly checkpointWrites = new Map<string, Promise<void>>();
  private readonly lastCheckpoint = new Map<string, { trackId: string; time: number }>();
  private readonly displayReservations = new Map<string, { sessionId: string; until: number; timer: NodeJS.Timeout }>();
  private readonly tvPairings = new Map<string, { socketId: string; expiresAt: number; timer: NodeJS.Timeout }>();
  private readonly socketPairCode = new Map<string, string>();
  private roomMembers = new Map<string, Map<string, RoomMember>>();

  constructor(
    private readonly queueService: QueueService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket) {
    this.logger.log(`Client connected: ${client.id}`);
  }

  async handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
    this.clearTvPairing(client.id);
    const session = this.socketRoomMap.get(client.id);
    if (!session) return;

    this.socketRoomMap.delete(client.id);
    this.removed.delete(client.id);
    const { roomCode, nickname } = session;
    const previousOwner = this.getPlaybackDevice(roomCode)?.socketId;
    const members = this.roomMembers.get(roomCode);
    members?.delete(client.id);
    if (!members?.size) this.roomMembers.delete(roomCode);
    if (!members?.size) {
      this.dj.delete(roomCode);
      this.playback.delete(roomCode);
      this.lastCheckpoint.delete(roomCode);
    }
    const vote = this.votes.get(roomCode);
    if (vote?.voters.delete(client.id)) this.broadcastVote(roomCode);
    if (!members?.size) this.votes.delete(roomCode);
    this.broadcastDeviceChange(roomCode, previousOwner);
    this.broadcastMembers(roomCode, 'guest:left', nickname);

    try {
      await this.prisma.guestSession.deleteMany({ where: { socketId: client.id } });
    } catch (error) {
      this.logger.error(`Error cleaning up session for ${client.id}`, error);
    }
  }

  private getPlaybackDevice(roomCode: string, fallback?: PlaybackState): PlaybackDevice | null {
    const members = Array.from(this.roomMembers.get(roomCode)?.values() ?? []);
    const reservation = this.displayReservations.get(roomCode);
    const reserved = reservation && reservation.until > Date.now();
    const owner = reserved
      ? (members.find((member) => member.role === 'display' &&
          this.socketRoomMap.get(member.socketId)?.displaySessionId === reservation.sessionId)
        ?? members.find((member) => member.role === 'display'))
      : members.find((member) => member.role === 'display') ?? members.find((member) => member.role === 'host');
    if (owner?.role === 'guest' || (!owner && !reserved)) return null;

    const state = fallback ?? this.playback.get(roomCode);
    return {
      socketId: owner?.socketId ?? null,
      role: owner?.role ?? 'display',
      checkpoint: state?.trackId ? {
        trackId: state.trackId,
        currentTime: state.currentTime,
        isPlaying: state.isPlaying,
      } : undefined,
    };
  }

  private reserveDisplay(roomCode: string, sessionId: string, until: number) {
    const previous = this.displayReservations.get(roomCode);
    if (previous) clearTimeout(previous.timer);
    const expire = () => {
      this.displayReservations.delete(roomCode);
      if (!this.roomMembers.has(roomCode)) return;
      void this.broadcastRoomState(roomCode).catch((error) => {
        this.logger.warn(`Could not refresh the room after the display lease expired: ${String(error)}`);
      });
    };
    const timer = setTimeout(expire, Math.max(0, until - Date.now()));
    timer.unref();
    this.displayReservations.set(roomCode, { sessionId, until, timer });
  }

  private async renewDisplayLease(client: Socket, roomCode: string) {
    const session = this.socketRoomMap.get(client.id);
    if (session?.role !== 'display' || !session.displaySessionId || !this.isPlaybackDevice(client, roomCode)) return;

    const previous = this.displayReservations.get(roomCode);
    const now = new Date();
    const until = now.getTime() + DISPLAY_LEASE_MS;
    const result = await this.prisma.room.updateMany({
      where: { code: roomCode },
      data: { displaySessionId: session.displaySessionId, displayLeaseUntil: new Date(until) },
    });
    if (!result.count || !this.isPlaybackDevice(client, roomCode)) return;
    this.reserveDisplay(roomCode, session.displaySessionId, until);
    if (!previous) {
      this.server.to(`room:${roomCode}`).emit('player:device', this.getPlaybackDevice(roomCode));
    }
    client.emit('player:display_lease', { validForMs: Math.max(0, until - Date.now()) });
  }

  private broadcastDeviceChange(roomCode: string, previousOwner?: string | null) {
    const device = this.getPlaybackDevice(roomCode);
    if (device?.socketId !== previousOwner) {
      this.server.to(`room:${roomCode}`).emit('player:device', device);
    }
  }

  private isPlaybackDevice(client: Socket, roomCode: string) {
    return this.getPlaybackDevice(roomCode)?.socketId === client.id;
  }

  private checkpointPlayback(roomCode: string, state: PlaybackState, flush: boolean): Promise<void> {
    const trackId = state.trackId;
    if (!trackId) return Promise.resolve();
    const last = this.lastCheckpoint.get(roomCode);
    const now = Date.now();
    if (!flush && last?.trackId === trackId && now - last.time < CHECKPOINT_INTERVAL_MS) {
      return Promise.resolve();
    }
    this.lastCheckpoint.set(roomCode, { trackId, time: now });
    const before = this.checkpointWrites.get(roomCode) ?? Promise.resolve();
    const write = before.then(async () => {
      await this.prisma.queueItem.updateMany({
        where: { id: trackId, room: { code: roomCode }, status: 'PLAYING' },
        data: { playbackPosition: state.currentTime, playbackPaused: !state.isPlaying },
      });
    }).catch((error) => {
      this.logger.warn(`Could not save playback for ${roomCode}: ${String(error)}`);
    }).finally(() => {
      if (this.checkpointWrites.get(roomCode) === write) this.checkpointWrites.delete(roomCode);
    });
    this.checkpointWrites.set(roomCode, write);
    return write;
  }

  private displayToken(hostToken: string) {
    return createHmac('sha256', hostToken).update('partytube:display:v1').digest('hex');
  }

  private clearTvPairing(socketId: string) {
    const code = this.socketPairCode.get(socketId);
    if (!code) return;
    this.socketPairCode.delete(socketId);
    const entry = this.tvPairings.get(code);
    if (entry?.socketId === socketId) {
      clearTimeout(entry.timer);
      this.tvPairings.delete(code);
    }
  }

  private generatePairCode(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += PAIR_CODE_ALPHABET[randomInt(PAIR_CODE_ALPHABET.length)];
      }
      if (!this.tvPairings.has(code)) return code;
    }
    throw new Error('Could not allocate unique TV pairing code');
  }

  @SubscribeMessage('tv:register_pair')
  handleRegisterTvPair(@ConnectedSocket() client: Socket): TvPairCodePayload {
    this.clearTvPairing(client.id);
    const code = this.generatePairCode();
    const expiresAt = Date.now() + TV_PAIR_TTL_MS;
    const timer = setTimeout(() => {
      const current = this.tvPairings.get(code);
      if (current?.socketId === client.id) {
        this.tvPairings.delete(code);
        if (this.socketPairCode.get(client.id) === code) {
          this.socketPairCode.delete(client.id);
        }
      }
    }, TV_PAIR_TTL_MS);
    timer.unref();
    this.tvPairings.set(code, { socketId: client.id, expiresAt, timer });
    this.socketPairCode.set(client.id, code);
    const payload: TvPairCodePayload = { code, expiresAt };
    client.emit('tv:pair_code', payload);
    return payload;
  }

  @SubscribeMessage('host:pair_tv')
  async handleHostPairTv(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: HostPairTvPayload,
  ): Promise<HostPairTvAck> {
    const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
    const pairCode = typeof payload?.pairCode === 'string'
      ? payload.pairCode.trim().toUpperCase().replace(/[\s-]/g, '')
      : '';
    if (!this.requireHostSession(client, roomCode)) {
      return { ok: false, error: 'UNAUTHORIZED_HOST' };
    }
    const entry = this.tvPairings.get(pairCode);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (entry) this.clearTvPairing(entry.socketId);
      return { ok: false, error: 'INVALID_PAIR_CODE' };
    }
    const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
    if (!room || (room.status && room.status !== 'ACTIVE')) {
      return { ok: false, error: 'ROOM_NOT_FOUND' };
    }
    this.clearTvPairing(entry.socketId);
    this.server.to(entry.socketId).emit('tv:paired', {
      roomCode: room.code,
      displayToken: this.displayToken(room.hostToken),
      title: room.title,
    });
    return { ok: true };
  }

  private validDisplayToken(token: string | undefined, hostToken: string) {
    return typeof token === 'string' && /^[0-9a-f]{64}$/.test(token) &&
      timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(this.displayToken(hostToken), 'hex'));
  }

  private broadcastMembers(roomCode: string, event: 'guest:joined' | 'guest:left', nickname: string) {
    const members = Array.from(this.roomMembers.get(roomCode)?.values() ?? []);
    const channel = this.server.to(`room:${roomCode}`);
    channel.emit('room:members', members);
    channel.emit(event, { nickname, guestCount: members.length, members });
  }

  private async roomState(roomCode: string) {
    const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
    if (!room) return;

    const [queue, history] = await Promise.all([
      this.queueService.getQueue(room.id),
      this.queueService.getHistory(room.id),
    ]);
    const currentTrack = queue.find((item) => item.status === 'PLAYING') ?? null;
    const members = Array.from(this.roomMembers.get(roomCode)?.values() ?? []);
    const playback = this.playback.get(roomCode);
    const storedPlayback = currentTrack && currentTrack.playbackPosition != null ? {
      trackId: currentTrack.id,
      currentTime: currentTrack.playbackPosition,
      duration: currentTrack.durationSeconds,
      isPlaying: currentTrack.playbackPaused !== true,
    } : undefined;
    const matchingPlayback = currentTrack && playback?.trackId === currentTrack.id ? playback : storedPlayback;
    const settings = this.roomSettings(room);
    const pending = queue.filter((item) => item.status === 'PENDING');
    return {
      roomId: room.id,
      roomCode: room.code,
      title: room.title,
      autoDj: this.dj.get(roomCode)?.name,
      currentTrack,
      queue: settings.fairQueue ? fairQueueOrder(pending, history, currentTrack ? requesterKey(currentTrack) : undefined) : pending,
      requests: queue.filter((item) => item.status === 'REQUESTED'),
      settings,
      skipVote: this.skipVote(roomCode, currentTrack?.id),
      playbackDevice: this.getPlaybackDevice(roomCode, matchingPlayback),
      displayLeaseRequired: true,
      history,
      members,
      guestCount: members.length,
      isPlaying: matchingPlayback?.isPlaying ?? Boolean(currentTrack),
      currentTime: matchingPlayback?.currentTime,
      duration: matchingPlayback?.duration,
      status: room.status,
    };
  }

  private readonly pendingBroadcasts = new Map<string, symbol>();

  private async broadcastRoomState(roomCode: string) {
    // Concurrent approvals can finish reading the database out of order.
    const ticket = Symbol();
    this.pendingBroadcasts.set(roomCode, ticket);
    let state;
    try {
      state = await this.roomState(roomCode);
      if (!state || this.pendingBroadcasts.get(roomCode) !== ticket) return;
    } finally {
      if (this.pendingBroadcasts.get(roomCode) === ticket) this.pendingBroadcasts.delete(roomCode);
    }
    const channel = this.server.to(`room:${roomCode}`);
    channel.emit('room:state', state);
    channel.emit('queue:updated', state.queue);
    channel.emit('queue:history', state.history);
  }

  private requireMember(client: Socket, roomCode: string) {
    const session = this.socketRoomMap.get(client.id);
    if (session && session.roomCode === roomCode) return session;

    client.emit('error:message', { code: 'NOT_IN_ROOM', message: 'Join the room first' });
    return undefined;
  }

  private requireHostSession(client: Socket, roomCode: string): boolean {
    const session = this.socketRoomMap.get(client.id);
    if (session?.role === 'host' && session.roomCode === roomCode) return true;

    client.emit('error:message', {
      code: 'UNAUTHORIZED_HOST',
      message: 'Only the host of this room can report playback changes',
    });
    return false;
  }

  private announceTrack(roomCode: string, track: Awaited<ReturnType<QueueService['getNextTrack']>>) {
    if (track === undefined) return;
    this.playback.delete(roomCode);
    this.lastCheckpoint.delete(roomCode);
    this.votes.delete(roomCode);
    this.broadcastVote(roomCode);
    this.server.to(`room:${roomCode}`).emit('track:now_playing', {
      track,
      startedAt: Date.now(),
      isPlaying: Boolean(track),
    });
  }

  @SubscribeMessage('room:join')
  async handleJoinRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: JoinRoomPayload,
  ) {
    if (this.pendingJoins.has(client.id)) return;
    this.pendingJoins.add(client.id);
    try {
      const roomCode = payload.roomCode?.trim().toUpperCase();
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room || (room.status && room.status !== 'ACTIVE')) {
        client.emit('error:message', { code: 'ROOM_NOT_FOUND', message: `Room ${roomCode} not found` });
        return;
      }

      const isHost = payload.role === 'host';
      const isDisplay = payload.role === 'display';
      if (isHost && (!payload.hostToken || room.hostToken !== payload.hostToken)) {
        client.emit('error:message', { code: 'UNAUTHORIZED_HOST', message: 'Invalid host token' });
        return;
      }

      if (isDisplay && !this.validDisplayToken(payload.displayToken, room.hostToken)) {
        client.emit('error:message', { code: 'UNAUTHORIZED_DISPLAY', message: 'Invalid TV display link' });
        return;
      }

      if (!this.displayReservations.has(roomCode) &&
          room.displaySessionId && room.displayLeaseUntil && room.displayLeaseUntil.getTime() > Date.now()) {
        this.reserveDisplay(roomCode, room.displaySessionId, room.displayLeaseUntil.getTime());
      }

      const existing = this.socketRoomMap.get(client.id);
      if (existing) {
        if (existing.roomCode === roomCode && existing.role === payload.role) {
          client.emit('room:state', await this.roomState(roomCode));
          if (isHost) client.emit('host:display_token', this.displayToken(room.hostToken));
        } else {
          client.emit('error:message', { code: 'ALREADY_JOINED', message: 'Reconnect to change rooms' });
        }
        return;
      }

      const role = isHost ? 'host' : isDisplay ? 'display' : 'guest';
      const requestedNickname = payload.nickname?.trim().slice(0, 20);
      const reservedNames = ['Host (TV)', 'Host', 'TV Display', 'Auto DJ'];
      const customName = requestedNickname && !reservedNames.includes(requestedNickname) ? requestedNickname : undefined;
      const nickname = isHost ? (customName ?? 'Host') : isDisplay ? 'TV Display' : (customName ?? 'Party Guest');

      await this.prisma.guestSession.create({ data: { roomId: room.id, socketId: client.id, nickname } });
      await client.join(`room:${roomCode}`);
      if (!client.connected) {
        await this.prisma.guestSession.deleteMany({ where: { socketId: client.id } });
        return;
      }

      const previousOwner = this.getPlaybackDevice(roomCode)?.socketId;
      const displaySessionId = isDisplay && typeof payload.displaySessionId === 'string' &&
        /^[a-zA-Z0-9_-]{8,80}$/.test(payload.displaySessionId) ? payload.displaySessionId : isDisplay ? client.id : undefined;
      // Only the derived room-specific identifier is public. Never accept it as proof of ownership.
      const key = typeof payload.guestKey === 'string' && /^[a-f0-9]{48}$/.test(payload.guestKey)
        ? payload.guestKey : randomUUID();
      const requesterId = role === 'guest'
        ? createHmac('sha256', room.hostToken).update('guest:' + key).digest('hex') : undefined;
      this.socketRoomMap.set(client.id, { roomCode, nickname, role, displaySessionId, requesterId });
      const members = this.roomMembers.get(roomCode) ?? new Map<string, RoomMember>();
      members.set(client.id, { socketId: client.id, nickname, role, isHost, requesterId, joinedAt: Date.now() });
      this.roomMembers.set(roomCode, members);
      this.broadcastDeviceChange(roomCode, previousOwner);
      if (isDisplay) await this.renewDisplayLease(client, roomCode);

      const state = await this.roomState(roomCode);
      if (!client.connected || !state) return;
      client.emit('room:state', state);
      const roomMemberList = [...members.values()];
      const hasHost = roomMemberList.some((m) => m.role === 'host');
      const hasDisplay = roomMemberList.some((m) => m.role === 'display');
      const activePending = this.pendingHostTransfers.get(roomCode);
      const activePendingValid = Boolean(activePending && activePending.until > Date.now());
      if (isHost) {
        this.pendingHostTransfers.delete(roomCode);
        client.emit('host:display_token', this.displayToken(room.hostToken));
      } else if (role === 'guest' && requesterId) {
        const isPendingTarget = Boolean(activePendingValid && activePending!.requesterId === requesterId);
        const hasOtherPending = Boolean(activePendingValid && activePending!.requesterId !== requesterId);
        if (isPendingTarget || (hasDisplay && !hasHost && !hasOtherPending)) {
          if (!isPendingTarget) {
            this.pendingHostTransfers.set(roomCode, {
              requesterId,
              until: Date.now() + 5 * 60_000,
            });
          }
          client.emit('room:host_transferred', {
            roomCode,
            hostToken: room.hostToken,
            to: nickname,
          });
        }
      } else if (role === 'display' && !hasHost && !activePendingValid) {
        const firstGuest = roomMemberList
          .filter((m) => m.role === 'guest' && m.requesterId)
          .sort((a, b) => a.joinedAt - b.joinedAt)[0];
        if (firstGuest?.requesterId) {
          this.pendingHostTransfers.set(roomCode, {
            requesterId: firstGuest.requesterId,
            until: Date.now() + 5 * 60_000,
          });
          this.server.to(firstGuest.socketId).emit('room:host_transferred', {
            roomCode,
            hostToken: room.hostToken,
            to: firstGuest.nickname,
          });
        }
      }
      this.broadcastMembers(roomCode, 'guest:joined', nickname);
    } catch (error) {
      this.logger.error('Join room error', error);
      client.emit('error:message', { code: 'JOIN_ERROR', message: 'Could not join room' });
    } finally {
      this.pendingJoins.delete(client.id);
    }
  }

  private roomSettings(room: Partial<Omit<RoomSettings, 'skipMode'>> & { skipMode?: string }): RoomSettings {
    return {
      fairQueue: room.fairQueue ?? defaultRoomSettings.fairQueue,
      unlimitedQueue: room.unlimitedQueue ?? defaultRoomSettings.unlimitedQueue,
      guestApproval: room.guestApproval ?? defaultRoomSettings.guestApproval,
      guestSeek: room.guestSeek ?? defaultRoomSettings.guestSeek,
      karaoke: room.karaoke ?? defaultRoomSettings.karaoke,
      hideVideo: room.hideVideo ?? defaultRoomSettings.hideVideo,
      skipIntro: room.skipIntro ?? defaultRoomSettings.skipIntro,
      endApplause: room.endApplause ?? defaultRoomSettings.endApplause,
      skipMode: room.skipMode === 'auto' || room.skipMode === 'host' ? room.skipMode : 'off',
      skipThreshold: room.skipThreshold ?? defaultRoomSettings.skipThreshold,
    };
  }

  private skipVote(roomCode: string, trackId?: string): SkipVote {
    const vote = this.votes.get(roomCode);
    if (!vote || (trackId !== undefined && vote.trackId !== trackId)) {
      return { trackId: trackId ?? null, voters: [] };
    }
    return { trackId: vote.trackId, voters: Array.from(vote.voters) };
  }

  private broadcastVote(roomCode: string) {
    this.server.to(`room:${roomCode}`).emit('player:skip_votes', this.skipVote(roomCode));
  }

  private canManage(client: Socket, roomCode: string) {
    const member = this.roomMembers.get(roomCode)?.get(client.id);
    return Boolean(member?.isHost || member?.coHost);
  }

  @SubscribeMessage('room:cohost')
  handleCoHost(@ConnectedSocket() client: Socket,
    @MessageBody() data: { roomCode: string; socketId: string; enabled: boolean }) {
    if (!data || !this.requireHostSession(client, data.roomCode) || typeof data.enabled !== 'boolean') return;
    const members = this.roomMembers.get(data.roomCode);
    const target = members?.get(data.socketId);
    if (!members || target?.role !== 'guest') return;
    target.coHost = data.enabled;
    this.server.to('room:' + data.roomCode).emit('room:members', [...members.values()]);
  }

  @SubscribeMessage('room:transfer_host')
  async handleTransferHost(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { roomCode: string; socketId: string },
  ) {
    const roomCode = typeof data?.roomCode === 'string' ? data.roomCode.trim().toUpperCase() : '';
    if (!roomCode || !data?.socketId || !this.requireHostSession(client, roomCode)) return;
    const members = this.roomMembers.get(roomCode);
    const target = members?.get(data.socketId);
    if (!members || !target || target.role !== 'guest') return;
    try {
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room) return;
      if (target.requesterId) {
        this.pendingHostTransfers.set(roomCode, {
          requesterId: target.requesterId,
          until: Date.now() + 5 * 60_000,
        });
      }
      const previousOwner = this.getPlaybackDevice(roomCode)?.socketId;
      const demotedHostIds: string[] = [];
      for (const member of members.values()) {
        if (member.role === 'host') {
          member.role = 'guest';
          member.isHost = false;
          const session = this.socketRoomMap.get(member.socketId);
          if (session) session.role = 'guest';
          demotedHostIds.push(member.socketId);
        }
      }
      const recipientIds = new Set<string>([target.socketId]);
      if (target.requesterId) {
        for (const member of members.values()) {
          if (member.role === 'guest' && member.requesterId === target.requesterId) {
            recipientIds.add(member.socketId);
          }
        }
      }
      for (const recipientId of recipientIds) {
        this.server.to(recipientId).emit('room:host_transferred', {
          roomCode,
          hostToken: room.hostToken,
          to: target.nickname,
        });
      }
      for (const hostSocketId of demotedHostIds) {
        this.server.to(hostSocketId).emit('room:host_demoted', {
          roomCode,
          to: target.nickname,
        });
      }
      this.broadcastDeviceChange(roomCode, previousOwner);
      this.server.to('room:' + roomCode).emit('room:members', [...members.values()]);
    } catch (error) {
      this.logger.error('Transfer host error', error);
      client.emit('error:message', { code: 'TRANSFER_HOST_ERROR', message: 'Could not transfer host' });
    }
  }

  @SubscribeMessage('room:reaction')
  handleReaction(@ConnectedSocket() client: Socket,
    @MessageBody() data: { roomCode: string; emoji: typeof reactions[number] }) {
    const session = this.requireMember(client, data?.roomCode);
    if (session?.role !== 'guest' || !reactions.includes(data.emoji)) return;
    const now = Date.now();
    if (now - (session.lastReaction ?? 0) < 1200) return;
    session.lastReaction = now;
    this.server.to('room:' + session.roomCode).emit('room:reaction', data.emoji);
  }

  @SubscribeMessage('room:show_qr')
  handleQr(@ConnectedSocket() client: Socket, @MessageBody() data: { roomCode: string }) {
    const roomCode = typeof data?.roomCode === 'string' ? data.roomCode.trim().toUpperCase() : '';
    if (!roomCode) return;
    if (!this.isPlaybackDevice(client, roomCode) && !this.requireHostSession(client, roomCode)) return;
    this.server.to('room:' + roomCode).emit('room:show_qr');
  }

  @SubscribeMessage('room:tv_queue')
  handleTvQueue(@ConnectedSocket() client: Socket, @MessageBody() data: { roomCode: string; visible?: boolean }) {
    const roomCode = typeof data?.roomCode === 'string' ? data.roomCode.trim().toUpperCase() : '';
    if (!roomCode) return;
    const session = this.socketRoomMap.get(client.id);
    const isHost = session?.role === 'host' && session.roomCode === roomCode;
    if (!isHost && !this.isPlaybackDevice(client, roomCode)) return;
    this.server.to('room:' + roomCode).emit('room:tv_queue', typeof data?.visible === 'boolean' ? { visible: data.visible } : {});
  }

  @SubscribeMessage('room:tv_toggle_hide_video')
  async handleTvToggleHideVideo(@ConnectedSocket() client: Socket, @MessageBody() data: { roomCode: string }) {
    const roomCode = typeof data?.roomCode === 'string' ? data.roomCode.trim().toUpperCase() : '';
    if (!roomCode || !this.isPlaybackDevice(client, roomCode)) return;
    try {
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room) return;
      await this.prisma.room.update({ where: { code: roomCode }, data: { hideVideo: !room.hideVideo } });
      await this.broadcastRoomState(roomCode);
    } catch (error) {
      this.logger.error('Could not toggle hideVideo from TV', error);
    }
  }

  @SubscribeMessage('player:test_applause')
  handleTestApplause(@ConnectedSocket() client: Socket, @MessageBody() data: { roomCode: string }) {
    const roomCode = typeof data?.roomCode === 'string' ? data.roomCode.trim().toUpperCase() : '';
    if (!roomCode || !this.requireHostSession(client, roomCode)) return;
    const device = this.getPlaybackDevice(roomCode);
    if (device?.role === 'display' && device.socketId) {
      this.server.to(device.socketId).emit('player:test_applause');
    }
  }

  @SubscribeMessage('room:recap')
  async handleRecap(@ConnectedSocket() client: Socket, @MessageBody() data: { roomCode: string }) {
    if (!data || !this.requireHostSession(client, data.roomCode)) return;
    try {
      const room = await this.prisma.room.findUnique({ where: { code: data.roomCode } });
      if (room) return await this.queueService.recap(room.id);
    } catch (error) {
      this.logger.warn('Recap unavailable: ' + String(error));
    }
    return { error: true };
  }

  @SubscribeMessage('room:auto_dj')
  async handleDj(@ConnectedSocket() client: Socket,
    @MessageBody() data: { roomCode: string; name: string; tracks: AddQueueItemPayload[] }) {
    if (!data || !this.requireHostSession(client, data.roomCode)) return;
    const { roomCode, tracks, name } = data;
    if (typeof name !== 'string' || !Array.isArray(tracks) || tracks.length > 100 ||
        !tracks.every(track => this.validTrack(track))) {
      client.emit('error:message', { code: 'INVALID_PLAYLIST' });
      return;
    }
    try {
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room || !this.roomMembers.get(roomCode)?.get(client.id)?.isHost) return;
      if (tracks.length) {
        this.dj.set(roomCode, { name: name.slice(0, 80) || 'Auto DJ', tracks, cursor: 0, failures: 0 });
        const next = await this.fallback(roomCode, room.id);
        if (next) this.announceTrack(roomCode, next);
      } else this.dj.delete(roomCode);
      await this.broadcastRoomState(roomCode);
    } catch {
      client.emit('error:message', { code: 'PLAYLIST_ERROR' });
    }
  }

  private async fallback(roomCode: string, roomId: string) {
    const dj = this.dj.get(roomCode);
    if (!dj) return null;
    const next = await this.queueService.startFallback(roomId, dj.tracks[dj.cursor]);
    if (next) dj.cursor = (dj.cursor + 1) % dj.tracks.length;
    return next;
  }

  @SubscribeMessage('queue:undo')
  async handleUndo(@ConnectedSocket() client: Socket, @MessageBody() data: { roomCode: string; id: string }) {
    const entry = this.removed.get(client.id);
    const session = this.requireMember(client, data?.roomCode);
    if (!session || !entry || entry.item.id !== data.id || entry.until < Date.now() ||
        (!this.canManage(client, data.roomCode) && entry.item.requesterId !== session.requesterId)) {
      client.emit('error:message', { code: 'UNDO_ERROR' });
      return;
    }
    this.removed.delete(client.id);
    try {
      const item = await this.queueService.undoRemoval(entry.item);
      if (item.status === 'PENDING') {
        const next = await this.queueService.getNextTrack(item.roomId, null);
        if (next) this.announceTrack(data.roomCode, next);
      }
      await this.broadcastRoomState(data.roomCode);
    } catch {
      client.emit('error:message', { code: 'UNDO_ERROR' });
    }
  }

  @SubscribeMessage('room:settings')
  async handleSettings(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { roomCode: string; settings: RoomSettings; title?: string },
  ) {
    const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
    if (!this.requireHostSession(client, roomCode)) return;
    const settings = payload.settings;
    if (!settings || ![settings.fairQueue, settings.guestApproval, settings.guestSeek, settings.karaoke]
        .every((value) => typeof value === 'boolean') ||
        (settings.unlimitedQueue !== undefined && typeof settings.unlimitedQueue !== 'boolean') ||
        (settings.hideVideo !== undefined && typeof settings.hideVideo !== 'boolean') ||
        (settings.skipIntro !== undefined && typeof settings.skipIntro !== 'boolean') ||
        (settings.endApplause !== undefined && typeof settings.endApplause !== 'boolean') ||
        !['off', 'auto', 'host'].includes(settings.skipMode) ||
        !Number.isInteger(settings.skipThreshold) || settings.skipThreshold < 1 || settings.skipThreshold > 100) {
      client.emit('error:message', { code: 'INVALID_SETTINGS', message: 'Invalid room settings' });
      return;
    }
    try {
      const cleanedTitle = typeof payload.title === 'string' ? payload.title.trim().slice(0, 50) : '';
      await this.prisma.room.update({
        where: { code: roomCode },
        data: { ...this.roomSettings(settings), ...(cleanedTitle ? { title: cleanedTitle } : {}) },
      });
      if (settings.skipMode === 'off') this.votes.delete(roomCode);
      await this.broadcastRoomState(roomCode);
    } catch (error) {
      this.logger.error('Room settings could not be saved', error);
      client.emit('error:message', { code: 'SETTINGS_ERROR', message: 'Could not save room settings' });
    }
  }

  @SubscribeMessage('queue:decide_request')
  async handleRequestDecision(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { roomCode: string; queueItemId: string; approved: boolean },
  ) {
    const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
    if (!this.canManage(client, roomCode) || typeof payload.approved !== 'boolean') return;
    try {
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room) return;
      const request = await this.queueService.decideRequest(room.id, payload.queueItemId, payload.approved);
      for (const member of this.roomMembers.get(roomCode)?.values() ?? []) {
        if (request.requesterId && request.requesterId === member.requesterId) {
          this.server.to(member.socketId).emit('queue:decision', {
            title: request.title, approved: payload.approved, videoId: request.videoId,
          });
        }
      }
      if (payload.approved && !await this.queueService.getCurrentTrack(room.id)) {
        const next = await this.queueService.getNextTrack(room.id, null);
        if (next) this.announceTrack(roomCode, next);
      }
      await this.broadcastRoomState(roomCode);
    } catch (error) {
      if (error instanceof NotFoundException) {
        // Another moderator already handled it. Reconcile the list for everyone.
        await this.broadcastRoomState(roomCode);
        return;
      }
      client.emit('error:message', {
        code: 'REQUEST_ERROR',
        message: error instanceof HttpException ? error.message : 'Could not update song request',
      });
    }
  }

  @SubscribeMessage('player:vote_skip')
  async handleSkipVote(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { roomCode: string; trackId: string },
  ) {
    const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
    if (this.requireMember(client, roomCode)?.role !== 'guest') return;
    try {
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room) return;
      const settings = this.roomSettings(room);
      if (settings.skipMode === 'off') return;
      const current = await this.queueService.getCurrentTrack(room.id);
      if (!current || current.id !== payload.trackId) return;

      let vote = this.votes.get(roomCode);
      if (vote?.trackId !== current.id) {
        vote = { trackId: current.id, voters: new Set<string>() };
        this.votes.set(roomCode, vote);
      }
      if (!vote.voters.delete(client.id)) vote.voters.add(client.id);
      this.broadcastVote(roomCode);
      if (settings.skipMode === 'auto' && vote.voters.size >= settings.skipThreshold) {
        const next = await this.queueService.getNextTrack(room.id, current.id);
        if (next === undefined) return;
        this.announceTrack(roomCode, next ?? await this.fallback(roomCode, room.id));
        await this.broadcastRoomState(roomCode);
      }
    } catch (error) {
      this.logger.error('Skip vote error', error);
      client.emit('error:message', { code: 'VOTE_ERROR', message: 'Could not record skip vote' });
    }
  }

  private validTrack(track: AddQueueItemPayload): boolean {
    return Boolean(track && typeof track.videoId === 'string' && /^[\w-]{11}$/.test(track.videoId) &&
      typeof track.title === 'string' && track.title.trim() &&
      typeof track.thumbnailUrl === 'string' && typeof track.channelTitle === 'string' &&
      Number.isSafeInteger(track.durationSeconds) && track.durationSeconds >= 0 && track.durationSeconds <= 2147483647);
  }

  @SubscribeMessage('queue:restore_playlist')
  async handlePlaylistRestore(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { roomCode: string; tracks: AddQueueItemPayload[] },
  ) {
    const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
    const session = this.requireMember(client, roomCode);
    if (!session || session.role === 'display') return;
    if (!Array.isArray(payload.tracks) || payload.tracks.length > 100 ||
        !payload.tracks.every((track) => this.validTrack(track))) {
      client.emit('error:message', { code: 'INVALID_PLAYLIST', message: 'Invalid playlist tracks' });
      return;
    }
    try {
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room) return;
      const isManager = this.canManage(client, roomCode);
      const status = room.guestApproval && !isManager ? 'REQUESTED' : 'PENDING';
      const count = await this.queueService.restorePlaylist(
        room.id,
        payload.tracks.map((track) => ({
          ...track,
          singer: typeof track.singer === 'string' ? track.singer.trim().slice(0, 60) || undefined : undefined,
        })),
        room.karaoke,
        {
          addedBy: session.nickname,
          requesterId: session.requesterId,
          status,
        },
      );
      if (status === 'PENDING' && count && !await this.queueService.getCurrentTrack(room.id)) {
        const next = await this.queueService.getNextTrack(room.id, null);
        if (next) this.announceTrack(roomCode, next);
      }
      client.emit('queue:playlist_restored', { count, requested: status === 'REQUESTED' });
      await this.broadcastRoomState(roomCode);
    } catch (error) {
      this.logger.error('Playlist restore error', error);
      client.emit('error:message', { code: 'PLAYLIST_ERROR', message: 'Could not restore playlist' });
    }
  }

  @SubscribeMessage('queue:add')
  async handleAddQueue(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: AddQueueItemPayload,
  ) {
    try {
      const roomCode = payload.roomCode?.trim().toUpperCase();
      const session = this.requireMember(client, roomCode);
      if (!session || session.role === 'display') return;
      if (!this.validTrack(payload)) {
        client.emit('error:message', { code: 'INVALID_TRACK', message: 'Invalid track information' });
        return;
      }
      const room = await this.prisma.room.findUnique({
        where: { code: roomCode },
      });

      if (!room) {
        client.emit('error:message', { code: 'ROOM_NOT_FOUND', message: 'Room not found' });
        return;
      }

      const isHost = session.role === 'host';

      const added = await this.queueService.addTrack(room.id, {
        videoId: payload.videoId,
        title: payload.title,
        thumbnailUrl: payload.thumbnailUrl,
        channelTitle: payload.channelTitle,
        durationSeconds: payload.durationSeconds,
        singer: typeof payload.singer === 'string' ? payload.singer.trim().slice(0, 60) || undefined : undefined,
        addedBy: session.nickname,
        requesterId: session.requesterId,
        isHost,
      });

      // Q2 Decision: Broadcast toast notification when Host adds a song
      if (isHost) {
        this.server.to(`room:${roomCode}`).emit('toast:host_added', {
          title: payload.title,
          addedBy: 'Host',
        });
      }

      client.emit('queue:added', { title: added.title, requested: added.status === 'REQUESTED' });
      if (added.status !== 'REQUESTED' && !await this.queueService.getCurrentTrack(room.id)) {
        const next = await this.queueService.getNextTrack(room.id, null);
        if (next) this.announceTrack(roomCode, next);
      }

      await this.broadcastRoomState(roomCode);
    } catch (err: any) {
      this.logger.warn(`Add queue error: ${err.message}`);
      client.emit('error:message', {
        code: 'QUEUE_ADD_ERROR',
        message: err instanceof HttpException ? err.message : 'Could not add song to queue',
      });
    }
  }

  @SubscribeMessage('queue:remove')
  async handleRemoveQueue(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: RemoveQueueItemPayload,
  ) {
    try {
      const roomCode = payload.roomCode?.trim().toUpperCase();
      const session = this.requireMember(client, roomCode);
      if (!session || session.role === 'display') return;
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room) return;

      const item = await this.queueService.removeTrack(room.id, payload.queueItemId, {
        isHost: this.canManage(client, roomCode),
        requesterId: session.requesterId,
      });
      this.removed.set(client.id, { item, until: Date.now() + 10000 });
      client.emit('queue:removed', { id: item.id, title: item.title });
      await this.broadcastRoomState(roomCode);
    } catch (err: any) {
      this.logger.error(`Remove queue error: ${err.message}`);
      client.emit('error:message', { code: 'QUEUE_REMOVE_ERROR', message: err instanceof HttpException ? err.message : 'Could not remove song' });
    }
  }

  @SubscribeMessage('queue:reorder')
  async handleReorderQueue(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: ReorderQueuePayload,
  ) {
    try {
      const roomCode = payload.roomCode?.trim().toUpperCase();
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room) return;

      if (!this.canManage(client, roomCode)) {
        client.emit('error:message', { code: 'UNAUTHORIZED', message: 'Only host can reorder queue' });
        return;
      }

      if (room.fairQueue) return;
      await this.queueService.reorderQueue(room.id, payload.sourceIndex, payload.destinationIndex);
      await this.broadcastRoomState(roomCode);
    } catch (err: any) {
      this.logger.error(`Reorder queue error: ${err.message}`);
      client.emit('error:message', { code: 'QUEUE_REORDER_ERROR', message: err instanceof HttpException ? err.message : 'Could not reorder queue' });
    }
  }

  @SubscribeMessage('queue:shuffle')
  async handleShuffleQueue(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { roomCode: string },
  ) {
    try {
      const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
      if (!roomCode || !this.canManage(client, roomCode)) {
        client.emit('error:message', { code: 'UNAUTHORIZED', message: 'Only host can shuffle queue' });
        return;
      }
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room || room.fairQueue) return;
      await this.queueService.shuffleQueue(room.id);
      await this.broadcastRoomState(roomCode);
    } catch (err: any) {
      this.logger.error(`Shuffle queue error: ${err.message}`);
      client.emit('error:message', { code: 'QUEUE_SHUFFLE_ERROR', message: err instanceof HttpException ? err.message : 'Could not shuffle queue' });
    }
  }

  @SubscribeMessage('queue:clear')
  async handleClearQueue(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { roomCode: string },
  ) {
    try {
      const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
      if (!roomCode || !this.canManage(client, roomCode)) {
        client.emit('error:message', { code: 'UNAUTHORIZED', message: 'Only host can clear queue' });
        return;
      }
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room) return;
      const count = await this.queueService.clearQueue(room.id);
      client.emit('queue:cleared', { count });
      await this.broadcastRoomState(roomCode);
    } catch (err: any) {
      this.logger.error(`Clear queue error: ${err.message}`);
      client.emit('error:message', { code: 'QUEUE_CLEAR_ERROR', message: err instanceof HttpException ? err.message : 'Could not clear queue' });
    }
  }

  @SubscribeMessage('player:display_heartbeat')
  async handleDisplayHeartbeat(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { roomCode: string },
  ) {
    if (typeof payload?.roomCode !== 'string') return;
    try {
      await this.renewDisplayLease(client, payload.roomCode.trim().toUpperCase());
    } catch (error) {
      this.logger.warn(`Could not renew the display: ${String(error)}`);
    }
  }

  private getDisplaySocketIds(roomCode: string): string[] {
    return Array.from(this.roomMembers.get(roomCode)?.values() ?? [])
      .filter((member) => member.role === 'display')
      .map((member) => member.socketId);
  }

  @SubscribeMessage('player:control')
  handlePlayerControl(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: PlaybackCommand & { roomCode: string },
  ) {
    const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
    if (!this.requireHostSession(client, roomCode)) return;
    const device = this.getPlaybackDevice(roomCode);
    if (!device?.socketId || typeof payload.trackId !== 'string' ||
        (payload.state !== 'playing' && payload.state !== 'paused')) return;
    const targets = device.role === 'display' ? this.getDisplaySocketIds(roomCode) : [device.socketId];
    const command = { trackId: payload.trackId, state: payload.state };
    for (const socketId of targets.length ? targets : [device.socketId]) {
      this.server.to(socketId).emit('player:control_command', command);
    }
  }

  @SubscribeMessage('player:seek')
  async handlePlayerSeek(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: PlayerSeekPayload,
  ) {
    try {
      const roomCode = payload.roomCode?.trim().toUpperCase();
      const session = this.requireMember(client, roomCode);
      if (!session || session.role === 'display' || !Number.isFinite(payload.time) || payload.time < 0) return;
      if (session.role === 'guest') {
        const room = await this.prisma.room.findUnique({ where: { code: roomCode }, select: { guestSeek: true } });
        if (!room || room.guestSeek === false) return;
      }

      // Broadcast seek command to all connected TV displays (or Host player when no TV is active)
      const device = this.getPlaybackDevice(roomCode);
      if (!device?.socketId) return;
      const targets = device.role === 'display' ? this.getDisplaySocketIds(roomCode) : [device.socketId];
      const command = {
        time: payload.time,
        trackId: payload.trackId,
        by: session.nickname,
      };
      for (const socketId of targets.length ? targets : [device.socketId]) {
        this.server.to(socketId).emit('player:seek_command', command);
      }
    } catch (err: any) {
      this.logger.error(`Player seek error: ${err.message}`);
    }
  }

  @SubscribeMessage('player:time_update')
  async handlePlayerTimeUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: PlayerTimeUpdatePayload,
  ) {
    try {
      const roomCode = payload.roomCode?.trim().toUpperCase();
      if (!this.isPlaybackDevice(client, roomCode)) return;
      if (!Number.isFinite(payload.currentTime) || !Number.isFinite(payload.duration) ||
          payload.currentTime < 0 || payload.duration < 0) return;

      const previous = this.playback.get(roomCode);
      const trackId = payload.trackId ?? previous?.trackId;
      const duration = payload.duration;
      const currentTime = duration > 0 ? Math.min(payload.currentTime, duration) : payload.currentTime;
      const state = {
        trackId, currentTime, duration,
        isPlaying: typeof payload.isPlaying === 'boolean' ? payload.isPlaying
          : previous?.trackId === trackId ? previous?.isPlaying ?? true : true,
      };
      this.playback.set(roomCode, state);
      client.to(`room:${roomCode}`).emit('player:time_sync', { trackId, currentTime, duration });
      await this.checkpointPlayback(roomCode, state, payload.persistPosition === true);
    } catch (err: any) {
      this.logger.error(`Player time update error: ${err.message}`);
    }
  }

  @SubscribeMessage('player:state_change')
  async handlePlayerStateChange(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: PlayerStateChangePayload,
  ) {
    try {
      const roomCode = payload.roomCode?.trim().toUpperCase();
      if (!this.isPlaybackDevice(client, roomCode)) return;
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room || !this.isPlaybackDevice(client, roomCode)) return;

      if (payload.state === 'ended') {
        const next = await this.queueService.getNextTrack(room.id, payload.trackId);
        if (next === undefined) return;
        const dj = this.dj.get(roomCode);
        if (dj) dj.failures = 0;
        this.announceTrack(roomCode, next ?? await this.fallback(roomCode, room.id));
        await this.broadcastRoomState(roomCode);
      } else if (payload.state === 'playing' || payload.state === 'paused') {
        if (!Number.isFinite(payload.currentTime) || payload.currentTime < 0) return;
        const current = await this.queueService.getCurrentTrack(room.id);
        if (!current || !this.isPlaybackDevice(client, roomCode) ||
            (payload.trackId && current.id !== payload.trackId)) return;
        const previous = this.playback.get(roomCode);
        const duration = previous?.trackId === current.id ? previous.duration : current.durationSeconds;
        const state = {
          trackId: current.id, currentTime: payload.currentTime, duration,
          isPlaying: payload.state === 'playing',
        };
        this.playback.set(roomCode, state);
        this.server.to(`room:${roomCode}`).emit('player:sync', {
          trackId: current.id, state: payload.state, currentTime: payload.currentTime,
        });
        await this.checkpointPlayback(roomCode, state, true);
      }
    } catch (err: any) {
      this.logger.error(`Player state change error: ${err.message}`);
    }
  }

  @SubscribeMessage('player:playback_error')
  async handlePlaybackError(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { roomCode: string; trackTitle?: string; trackId?: string; interrupted?: boolean },
  ) {
    try {
      const roomCode = payload.roomCode?.trim().toUpperCase();
      if (!this.isPlaybackDevice(client, roomCode)) return;
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room || !this.isPlaybackDevice(client, roomCode)) return;

      const dj = this.dj.get(roomCode);
      const current = dj ? await this.queueService.getCurrentTrack(room.id) : null;
      const nextTrack = await this.queueService.skipTrack(room.id, payload.trackId);
      if (nextTrack === undefined) return;
      this.server.to(`room:${roomCode}`).emit('error:message', {
        code: payload.interrupted ? 'PLAYBACK_INTERRUPTED' : 'UNEMBEDDABLE_VIDEO',
        message: payload.interrupted ? 'Could not resume playback. Skipping to the next song.' :
          `Video "${payload.trackTitle || 'Track'}" is restricted from embed playback. Auto-skipping to next song...`,
      });

      // Try the next fallback, but stop after one failed pass through the playlist.
      if (dj && current?.addedBy === 'Auto DJ' && ++dj.failures >= dj.tracks.length && this.dj.get(roomCode) === dj) {
        this.dj.delete(roomCode);
      }
      this.announceTrack(roomCode, nextTrack ?? await this.fallback(roomCode, room.id));
      await this.broadcastRoomState(roomCode);
    } catch (err: any) {
      this.logger.error(`Playback error handler failed: ${err.message}`);
    }
  }

  @SubscribeMessage('player:skip')
  async handlePlayerSkip(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: PlayerSkipPayload,
  ) {
    try {
      const roomCode = payload.roomCode?.trim().toUpperCase();
      const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
      if (!room) return;

      if ((!payload.hostToken || room.hostToken !== payload.hostToken) && !this.isPlaybackDevice(client, roomCode)) {
        client.emit('error:message', { code: 'UNAUTHORIZED', message: 'Only host can skip tracks' });
        return;
      }

      const nextTrack = await this.queueService.skipTrack(room.id, payload.trackId);
      if (nextTrack === undefined) return;
      this.announceTrack(roomCode, nextTrack ?? await this.fallback(roomCode, room.id));
      await this.broadcastRoomState(roomCode);
    } catch (err: any) {
      this.logger.error(`Skip track error: ${err.message}`);
    }
  }
}
