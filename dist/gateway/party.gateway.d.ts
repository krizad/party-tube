import { OnGatewayConnection, OnGatewayDisconnect } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { QueueService } from '../queue/queue.service';
import { PrismaService } from '../prisma/prisma.service';
import { AddQueueItemPayload, JoinRoomPayload, PlayerSeekPayload, PlaybackCommand, PlayerSkipPayload, PlayerStateChangePayload, PlayerTimeUpdatePayload, RemoveQueueItemPayload, ReorderQueuePayload, RoomSettings } from '@partytube/shared-types';
export declare class PartyGateway implements OnGatewayConnection, OnGatewayDisconnect {
    private readonly queueService;
    private readonly prisma;
    server: Server;
    private readonly logger;
    private socketRoomMap;
    private readonly votes;
    private readonly pendingJoins;
    private readonly playback;
    private readonly checkpointWrites;
    private readonly lastCheckpoint;
    private readonly displayReservations;
    private roomMembers;
    constructor(queueService: QueueService, prisma: PrismaService);
    handleConnection(client: Socket): Promise<void>;
    handleDisconnect(client: Socket): Promise<void>;
    private getPlaybackDevice;
    private reserveDisplay;
    private renewDisplayLease;
    private broadcastDeviceChange;
    private isPlaybackDevice;
    private checkpointPlayback;
    private displayToken;
    private validDisplayToken;
    private broadcastMembers;
    private roomState;
    private broadcastRoomState;
    private requireMember;
    private requireHostSession;
    private announceTrack;
    handleJoinRoom(client: Socket, payload: JoinRoomPayload): Promise<void>;
    private roomSettings;
    private skipVote;
    private broadcastVote;
    handleSettings(client: Socket, payload: {
        roomCode: string;
        settings: RoomSettings;
    }): Promise<void>;
    handleRequestDecision(client: Socket, payload: {
        roomCode: string;
        queueItemId: string;
        approved: boolean;
    }): Promise<void>;
    handleSkipVote(client: Socket, payload: {
        roomCode: string;
        trackId: string;
    }): Promise<void>;
    private validTrack;
    handlePlaylistRestore(client: Socket, payload: {
        roomCode: string;
        tracks: AddQueueItemPayload[];
    }): Promise<void>;
    handleAddQueue(client: Socket, payload: AddQueueItemPayload): Promise<void>;
    handleRemoveQueue(client: Socket, payload: RemoveQueueItemPayload): Promise<void>;
    handleReorderQueue(client: Socket, payload: ReorderQueuePayload): Promise<void>;
    handleDisplayHeartbeat(client: Socket, payload: {
        roomCode: string;
    }): Promise<void>;
    handlePlayerControl(client: Socket, payload: PlaybackCommand & {
        roomCode: string;
    }): void;
    handlePlayerSeek(client: Socket, payload: PlayerSeekPayload): Promise<void>;
    handlePlayerTimeUpdate(client: Socket, payload: PlayerTimeUpdatePayload): Promise<void>;
    handlePlayerStateChange(client: Socket, payload: PlayerStateChangePayload): Promise<void>;
    handlePlaybackError(client: Socket, payload: {
        roomCode: string;
        trackTitle?: string;
        trackId?: string;
    }): Promise<void>;
    handlePlayerSkip(client: Socket, payload: PlayerSkipPayload): Promise<void>;
}
