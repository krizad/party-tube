"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var PartyGateway_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.PartyGateway = void 0;
const websockets_1 = require("@nestjs/websockets");
const node_crypto_1 = require("node:crypto");
const socket_io_1 = require("socket.io");
const common_1 = require("@nestjs/common");
const queue_service_1 = require("../queue/queue.service");
const prisma_service_1 = require("../prisma/prisma.service");
const shared_types_1 = require("@partytube/shared-types");
const DISPLAY_LEASE_MS = 60_000;
const CHECKPOINT_INTERVAL_MS = 8_000;
let PartyGateway = PartyGateway_1 = class PartyGateway {
    constructor(queueService, prisma) {
        this.queueService = queueService;
        this.prisma = prisma;
        this.logger = new common_1.Logger(PartyGateway_1.name);
        this.socketRoomMap = new Map();
        this.votes = new Map();
        this.pendingJoins = new Set();
        this.playback = new Map();
        this.checkpointWrites = new Map();
        this.lastCheckpoint = new Map();
        this.displayReservations = new Map();
        this.roomMembers = new Map();
    }
    async handleConnection(client) {
        this.logger.log(`Client connected: ${client.id}`);
    }
    async handleDisconnect(client) {
        this.logger.log(`Client disconnected: ${client.id}`);
        const session = this.socketRoomMap.get(client.id);
        if (!session)
            return;
        this.socketRoomMap.delete(client.id);
        const { roomCode, nickname } = session;
        const previousOwner = this.getPlaybackDevice(roomCode)?.socketId;
        const members = this.roomMembers.get(roomCode);
        members?.delete(client.id);
        if (!members?.size)
            this.roomMembers.delete(roomCode);
        if (!members?.size) {
            this.playback.delete(roomCode);
            this.lastCheckpoint.delete(roomCode);
        }
        const vote = this.votes.get(roomCode);
        if (vote?.voters.delete(client.id))
            this.broadcastVote(roomCode);
        if (!members?.size)
            this.votes.delete(roomCode);
        this.broadcastDeviceChange(roomCode, previousOwner);
        this.broadcastMembers(roomCode, 'guest:left', nickname);
        try {
            await this.prisma.guestSession.deleteMany({ where: { socketId: client.id } });
        }
        catch (error) {
            this.logger.error(`Error cleaning up session for ${client.id}`, error);
        }
    }
    getPlaybackDevice(roomCode, fallback) {
        const members = Array.from(this.roomMembers.get(roomCode)?.values() ?? []);
        const reservation = this.displayReservations.get(roomCode);
        const reserved = reservation && reservation.until > Date.now();
        const owner = reserved
            ? members.find((member) => member.role === 'display' &&
                this.socketRoomMap.get(member.socketId)?.displaySessionId === reservation.sessionId)
            : members.find((member) => member.role === 'display') ?? members.find((member) => member.role === 'host');
        if (owner?.role === 'guest' || (!owner && !reserved))
            return null;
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
    reserveDisplay(roomCode, sessionId, until) {
        const previous = this.displayReservations.get(roomCode);
        if (previous)
            clearTimeout(previous.timer);
        const expire = () => {
            this.displayReservations.delete(roomCode);
            if (!this.roomMembers.has(roomCode))
                return;
            void this.broadcastRoomState(roomCode).catch((error) => {
                this.logger.warn(`Could not refresh the room after the display lease expired: ${String(error)}`);
            });
        };
        const timer = setTimeout(expire, Math.max(0, until - Date.now()));
        timer.unref();
        this.displayReservations.set(roomCode, { sessionId, until, timer });
    }
    async renewDisplayLease(client, roomCode) {
        const session = this.socketRoomMap.get(client.id);
        if (session?.role !== 'display' || !session.displaySessionId || !this.isPlaybackDevice(client, roomCode))
            return;
        const previous = this.displayReservations.get(roomCode);
        const now = new Date();
        const until = now.getTime() + DISPLAY_LEASE_MS;
        const result = await this.prisma.room.updateMany({
            where: {
                code: roomCode,
                OR: [
                    { displaySessionId: session.displaySessionId },
                    { displayLeaseUntil: null },
                    { displayLeaseUntil: { lte: now } },
                ],
            },
            data: { displaySessionId: session.displaySessionId, displayLeaseUntil: new Date(until) },
        });
        if (!result.count || !this.isPlaybackDevice(client, roomCode))
            return;
        this.reserveDisplay(roomCode, session.displaySessionId, until);
        if (!previous) {
            this.server.to(`room:${roomCode}`).emit('player:device', this.getPlaybackDevice(roomCode));
        }
        client.emit('player:display_lease', { validForMs: Math.max(0, until - Date.now()) });
    }
    broadcastDeviceChange(roomCode, previousOwner) {
        const device = this.getPlaybackDevice(roomCode);
        if (device?.socketId !== previousOwner) {
            this.server.to(`room:${roomCode}`).emit('player:device', device);
        }
    }
    isPlaybackDevice(client, roomCode) {
        return this.getPlaybackDevice(roomCode)?.socketId === client.id;
    }
    checkpointPlayback(roomCode, state, flush) {
        const trackId = state.trackId;
        if (!trackId)
            return Promise.resolve();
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
            if (this.checkpointWrites.get(roomCode) === write)
                this.checkpointWrites.delete(roomCode);
        });
        this.checkpointWrites.set(roomCode, write);
        return write;
    }
    displayToken(hostToken) {
        return (0, node_crypto_1.createHmac)('sha256', hostToken).update('partytube:display:v1').digest('hex');
    }
    validDisplayToken(token, hostToken) {
        return typeof token === 'string' && /^[0-9a-f]{64}$/.test(token) &&
            (0, node_crypto_1.timingSafeEqual)(Buffer.from(token, 'hex'), Buffer.from(this.displayToken(hostToken), 'hex'));
    }
    broadcastMembers(roomCode, event, nickname) {
        const members = Array.from(this.roomMembers.get(roomCode)?.values() ?? []);
        const channel = this.server.to(`room:${roomCode}`);
        channel.emit('room:members', members);
        channel.emit(event, { nickname, guestCount: members.length, members });
    }
    async roomState(roomCode) {
        const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
        if (!room)
            return;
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
            currentTrack,
            queue: settings.fairQueue ? (0, queue_service_1.fairQueueOrder)(pending, history, currentTrack?.addedBy) : pending,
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
    async broadcastRoomState(roomCode) {
        const state = await this.roomState(roomCode);
        if (!state)
            return;
        const channel = this.server.to(`room:${roomCode}`);
        channel.emit('room:state', state);
        channel.emit('queue:updated', state.queue);
        channel.emit('queue:history', state.history);
    }
    requireMember(client, roomCode) {
        const session = this.socketRoomMap.get(client.id);
        if (session && session.roomCode === roomCode)
            return session;
        client.emit('error:message', { code: 'NOT_IN_ROOM', message: 'Join the room first' });
        return undefined;
    }
    requireHostSession(client, roomCode) {
        const session = this.socketRoomMap.get(client.id);
        if (session?.role === 'host' && session.roomCode === roomCode)
            return true;
        client.emit('error:message', {
            code: 'UNAUTHORIZED_HOST',
            message: 'Only the host of this room can report playback changes',
        });
        return false;
    }
    announceTrack(roomCode, track) {
        if (track === undefined)
            return;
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
    async handleJoinRoom(client, payload) {
        if (this.pendingJoins.has(client.id))
            return;
        this.pendingJoins.add(client.id);
        try {
            const roomCode = payload.roomCode?.trim().toUpperCase();
            const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
            if (!room) {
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
                    if (isHost)
                        client.emit('host:display_token', this.displayToken(room.hostToken));
                }
                else {
                    client.emit('error:message', { code: 'ALREADY_JOINED', message: 'Reconnect to change rooms' });
                }
                return;
            }
            const role = isHost ? 'host' : isDisplay ? 'display' : 'guest';
            const requestedNickname = payload.nickname?.trim().slice(0, 20);
            const guestNickname = requestedNickname === 'Host (TV)' ? 'Party Guest' : requestedNickname || 'Party Guest';
            const nickname = isHost ? 'Host (TV)' : isDisplay ? 'TV Display' : guestNickname;
            await this.prisma.guestSession.create({ data: { roomId: room.id, socketId: client.id, nickname } });
            await client.join(`room:${roomCode}`);
            if (!client.connected) {
                await this.prisma.guestSession.deleteMany({ where: { socketId: client.id } });
                return;
            }
            const previousOwner = this.getPlaybackDevice(roomCode)?.socketId;
            const displaySessionId = isDisplay && typeof payload.displaySessionId === 'string' &&
                /^[a-zA-Z0-9_-]{8,80}$/.test(payload.displaySessionId) ? payload.displaySessionId : isDisplay ? client.id : undefined;
            this.socketRoomMap.set(client.id, { roomCode, nickname, role, displaySessionId });
            const members = this.roomMembers.get(roomCode) ?? new Map();
            members.set(client.id, { socketId: client.id, nickname, role, isHost, joinedAt: Date.now() });
            this.roomMembers.set(roomCode, members);
            this.broadcastDeviceChange(roomCode, previousOwner);
            if (isDisplay)
                await this.renewDisplayLease(client, roomCode);
            const state = await this.roomState(roomCode);
            if (!client.connected || !state)
                return;
            client.emit('room:state', state);
            if (isHost)
                client.emit('host:display_token', this.displayToken(room.hostToken));
            this.broadcastMembers(roomCode, 'guest:joined', nickname);
        }
        catch (error) {
            this.logger.error('Join room error', error);
            client.emit('error:message', { code: 'JOIN_ERROR', message: 'Could not join room' });
        }
        finally {
            this.pendingJoins.delete(client.id);
        }
    }
    roomSettings(room) {
        return {
            fairQueue: room.fairQueue ?? shared_types_1.defaultRoomSettings.fairQueue,
            guestApproval: room.guestApproval ?? shared_types_1.defaultRoomSettings.guestApproval,
            guestSeek: room.guestSeek ?? shared_types_1.defaultRoomSettings.guestSeek,
            karaoke: room.karaoke ?? shared_types_1.defaultRoomSettings.karaoke,
            skipMode: room.skipMode === 'auto' || room.skipMode === 'host' ? room.skipMode : 'off',
            skipThreshold: room.skipThreshold ?? shared_types_1.defaultRoomSettings.skipThreshold,
        };
    }
    skipVote(roomCode, trackId) {
        const vote = this.votes.get(roomCode);
        if (!vote || (trackId !== undefined && vote.trackId !== trackId)) {
            return { trackId: trackId ?? null, voters: [] };
        }
        return { trackId: vote.trackId, voters: Array.from(vote.voters) };
    }
    broadcastVote(roomCode) {
        this.server.to(`room:${roomCode}`).emit('player:skip_votes', this.skipVote(roomCode));
    }
    async handleSettings(client, payload) {
        const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
        if (!this.requireHostSession(client, roomCode))
            return;
        const settings = payload.settings;
        if (!settings || ![settings.fairQueue, settings.guestApproval, settings.guestSeek, settings.karaoke]
            .every((value) => typeof value === 'boolean') ||
            !['off', 'auto', 'host'].includes(settings.skipMode) ||
            !Number.isInteger(settings.skipThreshold) || settings.skipThreshold < 1 || settings.skipThreshold > 100) {
            client.emit('error:message', { code: 'INVALID_SETTINGS', message: 'Invalid room settings' });
            return;
        }
        try {
            await this.prisma.room.update({ where: { code: roomCode }, data: this.roomSettings(settings) });
            if (settings.skipMode === 'off')
                this.votes.delete(roomCode);
            await this.broadcastRoomState(roomCode);
        }
        catch (error) {
            this.logger.error('Room settings could not be saved', error);
            client.emit('error:message', { code: 'SETTINGS_ERROR', message: 'Could not save room settings' });
        }
    }
    async handleRequestDecision(client, payload) {
        const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
        if (!this.requireHostSession(client, roomCode) || typeof payload.approved !== 'boolean')
            return;
        try {
            const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
            if (!room)
                return;
            await this.queueService.decideRequest(room.id, payload.queueItemId, payload.approved);
            if (payload.approved && !await this.queueService.getCurrentTrack(room.id)) {
                const next = await this.queueService.getNextTrack(room.id, null);
                if (next)
                    this.announceTrack(roomCode, next);
            }
            await this.broadcastRoomState(roomCode);
        }
        catch (error) {
            client.emit('error:message', {
                code: 'REQUEST_ERROR',
                message: error instanceof common_1.HttpException ? error.message : 'Could not update song request',
            });
        }
    }
    async handleSkipVote(client, payload) {
        const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
        if (this.requireMember(client, roomCode)?.role !== 'guest')
            return;
        try {
            const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
            if (!room)
                return;
            const settings = this.roomSettings(room);
            if (settings.skipMode === 'off')
                return;
            const current = await this.queueService.getCurrentTrack(room.id);
            if (!current || current.id !== payload.trackId)
                return;
            let vote = this.votes.get(roomCode);
            if (vote?.trackId !== current.id) {
                vote = { trackId: current.id, voters: new Set() };
                this.votes.set(roomCode, vote);
            }
            if (!vote.voters.delete(client.id))
                vote.voters.add(client.id);
            this.broadcastVote(roomCode);
            if (settings.skipMode === 'auto' && vote.voters.size >= settings.skipThreshold) {
                const next = await this.queueService.getNextTrack(room.id, current.id);
                if (next === undefined)
                    return;
                this.announceTrack(roomCode, next);
                await this.broadcastRoomState(roomCode);
            }
        }
        catch (error) {
            this.logger.error('Skip vote error', error);
            client.emit('error:message', { code: 'VOTE_ERROR', message: 'Could not record skip vote' });
        }
    }
    validTrack(track) {
        return Boolean(track && typeof track.videoId === 'string' && /^[\w-]{11}$/.test(track.videoId) &&
            typeof track.title === 'string' && track.title.trim() &&
            typeof track.thumbnailUrl === 'string' && typeof track.channelTitle === 'string' &&
            Number.isSafeInteger(track.durationSeconds) && track.durationSeconds >= 0 && track.durationSeconds <= 2147483647);
    }
    async handlePlaylistRestore(client, payload) {
        const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
        if (!this.requireHostSession(client, roomCode))
            return;
        if (!Array.isArray(payload.tracks) || payload.tracks.length > 50 ||
            !payload.tracks.every((track) => this.validTrack(track))) {
            client.emit('error:message', { code: 'INVALID_PLAYLIST', message: 'Invalid playlist tracks' });
            return;
        }
        try {
            const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
            if (!room)
                return;
            const count = await this.queueService.restorePlaylist(room.id, payload.tracks.map((track) => ({
                ...track,
                singer: typeof track.singer === 'string' ? track.singer.trim().slice(0, 60) || undefined : undefined,
            })), room.karaoke);
            if (count && !await this.queueService.getCurrentTrack(room.id)) {
                const next = await this.queueService.getNextTrack(room.id, null);
                if (next)
                    this.announceTrack(roomCode, next);
            }
            client.emit('queue:playlist_restored', { count });
            await this.broadcastRoomState(roomCode);
        }
        catch (error) {
            this.logger.error('Playlist restore error', error);
            client.emit('error:message', { code: 'PLAYLIST_ERROR', message: 'Could not restore playlist' });
        }
    }
    async handleAddQueue(client, payload) {
        try {
            const roomCode = payload.roomCode?.trim().toUpperCase();
            const session = this.requireMember(client, roomCode);
            if (!session || session.role === 'display')
                return;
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
                isHost,
            });
            if (isHost) {
                this.server.to(`room:${roomCode}`).emit('toast:host_added', {
                    title: payload.title,
                    addedBy: 'Host',
                });
            }
            client.emit('queue:added', { title: added.title, requested: added.status === 'REQUESTED' });
            if (added.status !== 'REQUESTED' && !await this.queueService.getCurrentTrack(room.id)) {
                const next = await this.queueService.getNextTrack(room.id, null);
                if (next)
                    this.announceTrack(roomCode, next);
            }
            await this.broadcastRoomState(roomCode);
        }
        catch (err) {
            this.logger.warn(`Add queue error: ${err.message}`);
            client.emit('error:message', {
                code: 'QUEUE_ADD_ERROR',
                message: err instanceof common_1.HttpException ? err.message : 'Could not add song to queue',
            });
        }
    }
    async handleRemoveQueue(client, payload) {
        try {
            const roomCode = payload.roomCode?.trim().toUpperCase();
            const session = this.requireMember(client, roomCode);
            if (!session || session.role === 'display')
                return;
            const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
            if (!room)
                return;
            const nextTrack = await this.queueService.removeTrack(room.id, payload.queueItemId, {
                isHost: session.role === 'host',
                nickname: session.nickname,
            });
            this.announceTrack(roomCode, nextTrack);
            client.emit('queue:removed');
            await this.broadcastRoomState(roomCode);
        }
        catch (err) {
            this.logger.error(`Remove queue error: ${err.message}`);
            client.emit('error:message', { code: 'QUEUE_REMOVE_ERROR', message: err instanceof common_1.HttpException ? err.message : 'Could not remove song' });
        }
    }
    async handleReorderQueue(client, payload) {
        try {
            const roomCode = payload.roomCode?.trim().toUpperCase();
            const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
            if (!room)
                return;
            if (!payload.hostToken || room.hostToken !== payload.hostToken) {
                client.emit('error:message', { code: 'UNAUTHORIZED', message: 'Only host can reorder queue' });
                return;
            }
            if (room.fairQueue)
                return;
            await this.queueService.reorderQueue(room.id, payload.sourceIndex, payload.destinationIndex);
            await this.broadcastRoomState(roomCode);
        }
        catch (err) {
            this.logger.error(`Reorder queue error: ${err.message}`);
            client.emit('error:message', { code: 'QUEUE_REORDER_ERROR', message: err instanceof common_1.HttpException ? err.message : 'Could not reorder queue' });
        }
    }
    async handleDisplayHeartbeat(client, payload) {
        if (typeof payload?.roomCode !== 'string')
            return;
        try {
            await this.renewDisplayLease(client, payload.roomCode.trim().toUpperCase());
        }
        catch (error) {
            this.logger.warn(`Could not renew the display: ${String(error)}`);
        }
    }
    handlePlayerControl(client, payload) {
        const roomCode = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
        if (!this.requireHostSession(client, roomCode))
            return;
        const device = this.getPlaybackDevice(roomCode);
        if (!device?.socketId || typeof payload.trackId !== 'string' ||
            (payload.state !== 'playing' && payload.state !== 'paused'))
            return;
        this.server.to(device.socketId).emit('player:control_command', {
            trackId: payload.trackId,
            state: payload.state,
        });
    }
    async handlePlayerSeek(client, payload) {
        try {
            const roomCode = payload.roomCode?.trim().toUpperCase();
            const session = this.requireMember(client, roomCode);
            if (!session || session.role === 'display' || !Number.isFinite(payload.time) || payload.time < 0)
                return;
            if (session.role === 'guest') {
                const room = await this.prisma.room.findUnique({ where: { code: roomCode }, select: { guestSeek: true } });
                if (!room || room.guestSeek === false)
                    return;
            }
            const device = this.getPlaybackDevice(roomCode);
            if (!device?.socketId)
                return;
            this.server.to(device.socketId).emit('player:seek_command', {
                time: payload.time,
                trackId: payload.trackId,
                by: session.nickname,
            });
        }
        catch (err) {
            this.logger.error(`Player seek error: ${err.message}`);
        }
    }
    async handlePlayerTimeUpdate(client, payload) {
        try {
            const roomCode = payload.roomCode?.trim().toUpperCase();
            if (!this.isPlaybackDevice(client, roomCode))
                return;
            if (!Number.isFinite(payload.currentTime) || !Number.isFinite(payload.duration) ||
                payload.currentTime < 0 || payload.duration < 0)
                return;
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
        }
        catch (err) {
            this.logger.error(`Player time update error: ${err.message}`);
        }
    }
    async handlePlayerStateChange(client, payload) {
        try {
            const roomCode = payload.roomCode?.trim().toUpperCase();
            if (!this.isPlaybackDevice(client, roomCode))
                return;
            const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
            if (!room || !this.isPlaybackDevice(client, roomCode))
                return;
            if (payload.state === 'ended') {
                const next = await this.queueService.getNextTrack(room.id, payload.trackId);
                if (next === undefined)
                    return;
                this.announceTrack(roomCode, next);
                await this.broadcastRoomState(roomCode);
            }
            else if (payload.state === 'playing' || payload.state === 'paused') {
                if (!Number.isFinite(payload.currentTime) || payload.currentTime < 0)
                    return;
                const current = await this.queueService.getCurrentTrack(room.id);
                if (!current || !this.isPlaybackDevice(client, roomCode) ||
                    (payload.trackId && current.id !== payload.trackId))
                    return;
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
        }
        catch (err) {
            this.logger.error(`Player state change error: ${err.message}`);
        }
    }
    async handlePlaybackError(client, payload) {
        try {
            const roomCode = payload.roomCode?.trim().toUpperCase();
            if (!this.isPlaybackDevice(client, roomCode))
                return;
            const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
            if (!room || !this.isPlaybackDevice(client, roomCode))
                return;
            const nextTrack = await this.queueService.skipTrack(room.id, payload.trackId);
            if (nextTrack === undefined)
                return;
            this.server.to(`room:${roomCode}`).emit('error:message', {
                code: 'UNEMBEDDABLE_VIDEO',
                message: `Video "${payload.trackTitle || 'Track'}" is restricted from embed playback. Auto-skipping to next song...`,
            });
            this.announceTrack(roomCode, nextTrack);
            await this.broadcastRoomState(roomCode);
        }
        catch (err) {
            this.logger.error(`Playback error handler failed: ${err.message}`);
        }
    }
    async handlePlayerSkip(client, payload) {
        try {
            const roomCode = payload.roomCode?.trim().toUpperCase();
            const room = await this.prisma.room.findUnique({ where: { code: roomCode } });
            if (!room)
                return;
            if (!payload.hostToken || room.hostToken !== payload.hostToken) {
                client.emit('error:message', { code: 'UNAUTHORIZED', message: 'Only host can skip tracks' });
                return;
            }
            const nextTrack = await this.queueService.skipTrack(room.id, payload.trackId);
            if (nextTrack === undefined)
                return;
            this.announceTrack(roomCode, nextTrack);
            await this.broadcastRoomState(roomCode);
        }
        catch (err) {
            this.logger.error(`Skip track error: ${err.message}`);
        }
    }
};
exports.PartyGateway = PartyGateway;
__decorate([
    (0, websockets_1.WebSocketServer)(),
    __metadata("design:type", socket_io_1.Server)
], PartyGateway.prototype, "server", void 0);
__decorate([
    (0, websockets_1.SubscribeMessage)('room:join'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handleJoinRoom", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('room:settings'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handleSettings", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('queue:decide_request'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handleRequestDecision", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('player:vote_skip'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handleSkipVote", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('queue:restore_playlist'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handlePlaylistRestore", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('queue:add'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handleAddQueue", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('queue:remove'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handleRemoveQueue", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('queue:reorder'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handleReorderQueue", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('player:display_heartbeat'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handleDisplayHeartbeat", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('player:control'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", void 0)
], PartyGateway.prototype, "handlePlayerControl", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('player:seek'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handlePlayerSeek", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('player:time_update'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handlePlayerTimeUpdate", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('player:state_change'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handlePlayerStateChange", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('player:playback_error'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handlePlaybackError", null);
__decorate([
    (0, websockets_1.SubscribeMessage)('player:skip'),
    __param(0, (0, websockets_1.ConnectedSocket)()),
    __param(1, (0, websockets_1.MessageBody)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [socket_io_1.Socket, Object]),
    __metadata("design:returntype", Promise)
], PartyGateway.prototype, "handlePlayerSkip", null);
exports.PartyGateway = PartyGateway = PartyGateway_1 = __decorate([
    (0, websockets_1.WebSocketGateway)({
        cors: {
            origin: '*',
        },
        pingInterval: 20_000,
        pingTimeout: 60_000,
    }),
    __metadata("design:paramtypes", [queue_service_1.QueueService,
        prisma_service_1.PrismaService])
], PartyGateway);
//# sourceMappingURL=party.gateway.js.map