import { Prisma } from '@partytube/database';
import { PrismaService } from '../prisma/prisma.service';
export interface AddTrackInput {
    videoId: string;
    title: string;
    thumbnailUrl: string;
    channelTitle: string;
    durationSeconds: number;
    addedBy: string;
    isHost?: boolean;
    singer?: string;
}
export declare function fairQueueOrder<T extends {
    addedBy: string;
}>(pending: T[], recentTracks: {
    addedBy: string;
}[], lastRequester?: string): T[];
export declare class QueueService {
    private readonly prisma;
    constructor(prisma: PrismaService);
    getQueue(roomId: string): Promise<{
        id: string;
        title: string;
        status: string;
        createdAt: Date;
        orderIndex: number;
        roomId: string;
        videoId: string;
        thumbnailUrl: string;
        channelTitle: string;
        durationSeconds: number;
        addedBy: string;
        singer: string | null;
        playedAt: Date | null;
    }[]>;
    getHistory(roomId: string, database?: Prisma.TransactionClient): Promise<{
        id: string;
        title: string;
        status: string;
        createdAt: Date;
        orderIndex: number;
        roomId: string;
        videoId: string;
        thumbnailUrl: string;
        channelTitle: string;
        durationSeconds: number;
        addedBy: string;
        singer: string | null;
        playedAt: Date | null;
    }[]>;
    getCurrentTrack(roomId: string): Promise<{
        id: string;
        title: string;
        status: string;
        createdAt: Date;
        orderIndex: number;
        roomId: string;
        videoId: string;
        thumbnailUrl: string;
        channelTitle: string;
        durationSeconds: number;
        addedBy: string;
        singer: string | null;
        playedAt: Date | null;
    }>;
    addTrack(roomId: string, input: AddTrackInput): Promise<{
        id: string;
        title: string;
        status: string;
        createdAt: Date;
        orderIndex: number;
        roomId: string;
        videoId: string;
        thumbnailUrl: string;
        channelTitle: string;
        durationSeconds: number;
        addedBy: string;
        singer: string | null;
        playedAt: Date | null;
    }>;
    restorePlaylist(roomId: string, tracks: AddTrackInput[], karaoke: boolean): Promise<number>;
    decideRequest(roomId: string, id: string, approved: boolean): Promise<void>;
    getNextTrack(roomId: string, expectedTrackId?: string | null): Promise<{
        id: string;
        title: string;
        status: string;
        createdAt: Date;
        orderIndex: number;
        roomId: string;
        videoId: string;
        thumbnailUrl: string;
        channelTitle: string;
        durationSeconds: number;
        addedBy: string;
        singer: string | null;
        playedAt: Date | null;
    }>;
    skipTrack(roomId: string, expectedTrackId?: string): Promise<{
        id: string;
        title: string;
        status: string;
        createdAt: Date;
        orderIndex: number;
        roomId: string;
        videoId: string;
        thumbnailUrl: string;
        channelTitle: string;
        durationSeconds: number;
        addedBy: string;
        singer: string | null;
        playedAt: Date | null;
    }>;
    removeTrack(roomId: string, queueItemId: string, actor: {
        isHost: boolean;
        nickname: string;
    }): Promise<{
        id: string;
        title: string;
        status: string;
        createdAt: Date;
        orderIndex: number;
        roomId: string;
        videoId: string;
        thumbnailUrl: string;
        channelTitle: string;
        durationSeconds: number;
        addedBy: string;
        singer: string | null;
        playedAt: Date | null;
    }>;
    reorderQueue(roomId: string, sourceIndex: number, destinationIndex: number): Promise<{
        id: string;
        title: string;
        status: string;
        createdAt: Date;
        orderIndex: number;
        roomId: string;
        videoId: string;
        thumbnailUrl: string;
        channelTitle: string;
        durationSeconds: number;
        addedBy: string;
        singer: string | null;
        playedAt: Date | null;
    }[]>;
    private promoteNextTrack;
    private writeQueue;
}
