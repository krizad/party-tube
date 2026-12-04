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
Object.defineProperty(exports, "__esModule", { value: true });
exports.QueueService = void 0;
exports.fairQueueOrder = fairQueueOrder;
const common_1 = require("@nestjs/common");
const database_1 = require("@partytube/database");
const prisma_service_1 = require("../prisma/prisma.service");
const MAX_PENDING_PER_GUEST = 5;
const OPEN_STATUSES = ['PENDING', 'REQUESTED'];
function fairQueueOrder(pending, recentTracks, lastRequester) {
    const lastTurn = new Map();
    [...recentTracks].reverse().forEach((track, index) => lastTurn.set(track.addedBy, index));
    if (lastRequester)
        lastTurn.set(lastRequester, recentTracks.length);
    const byRequester = new Map();
    for (const track of pending) {
        const tracks = byRequester.get(track.addedBy) ?? [];
        tracks.push(track);
        byRequester.set(track.addedBy, tracks);
    }
    const groups = [...byRequester.entries()].sort(([first], [second]) => (lastTurn.get(first) ?? -1) - (lastTurn.get(second) ?? -1));
    const ordered = [];
    const rounds = Math.max(0, ...groups.map(([, tracks]) => tracks.length));
    for (let round = 0; round < rounds; round++) {
        for (const [, tracks] of groups) {
            if (tracks[round])
                ordered.push(tracks[round]);
        }
    }
    return ordered;
}
let QueueService = class QueueService {
    constructor(prisma) {
        this.prisma = prisma;
    }
    async getQueue(roomId) {
        return this.prisma.queueItem.findMany({
            where: {
                roomId,
                status: {
                    in: ['PENDING', 'PLAYING', 'REQUESTED'],
                },
            },
            orderBy: [{ orderIndex: 'asc' }, { id: 'asc' }],
        });
    }
    async getHistory(roomId, database = this.prisma) {
        return database.queueItem.findMany({
            where: {
                roomId,
                status: 'PLAYED',
            },
            orderBy: {
                playedAt: 'desc',
            },
            take: 50,
        });
    }
    async getCurrentTrack(roomId) {
        return this.prisma.queueItem.findFirst({
            where: {
                roomId,
                status: 'PLAYING',
            },
            orderBy: [{ orderIndex: 'asc' }, { id: 'asc' }],
        });
    }
    async addTrack(roomId, input) {
        return this.writeQueue(async (tx) => {
            const room = await tx.room.findUnique({
                where: { id: roomId },
            });
            if (!room) {
                throw new common_1.NotFoundException('Room not found');
            }
            const existingPending = await tx.queueItem.findFirst({
                where: {
                    roomId,
                    videoId: input.videoId,
                    status: { in: OPEN_STATUSES },
                },
            });
            if (existingPending) {
                throw new common_1.BadRequestException(`"${input.title}" is already in the queue!`);
            }
            if (!input.isHost) {
                const pendingCount = await tx.queueItem.count({
                    where: {
                        roomId,
                        addedBy: input.addedBy,
                        status: { in: OPEN_STATUSES },
                    },
                });
                if (pendingCount >= MAX_PENDING_PER_GUEST) {
                    throw new common_1.BadRequestException(`You have reached the maximum quota of ${MAX_PENDING_PER_GUEST} pending songs! Please wait for your songs to play before adding more.`);
                }
            }
            const lastItem = await tx.queueItem.findFirst({
                where: { roomId },
                orderBy: { orderIndex: 'desc' },
            });
            const nextOrderIndex = (lastItem?.orderIndex ?? -1) + 1;
            return tx.queueItem.create({
                data: {
                    roomId,
                    videoId: input.videoId,
                    title: input.title,
                    thumbnailUrl: input.thumbnailUrl,
                    channelTitle: input.channelTitle,
                    durationSeconds: input.durationSeconds,
                    addedBy: input.addedBy,
                    singer: room.karaoke ? input.singer : undefined,
                    orderIndex: nextOrderIndex,
                    status: room.guestApproval && !input.isHost ? 'REQUESTED' : 'PENDING',
                },
            });
        });
    }
    async restorePlaylist(roomId, tracks, karaoke) {
        return this.writeQueue(async (tx) => {
            const queued = await tx.queueItem.findMany({
                where: { roomId, status: { in: OPEN_STATUSES } },
                select: { videoId: true },
            });
            const seen = new Set(queued.map((track) => track.videoId));
            const last = await tx.queueItem.findFirst({ where: { roomId }, orderBy: { orderIndex: 'desc' } });
            const additions = [];
            for (const track of tracks) {
                if (seen.has(track.videoId))
                    continue;
                seen.add(track.videoId);
                additions.push({
                    roomId,
                    videoId: track.videoId,
                    title: track.title,
                    thumbnailUrl: track.thumbnailUrl,
                    channelTitle: track.channelTitle,
                    durationSeconds: track.durationSeconds,
                    singer: karaoke ? track.singer : undefined,
                    addedBy: 'Host (TV)',
                    orderIndex: (last?.orderIndex ?? -1) + additions.length + 1,
                    status: 'PENDING',
                });
            }
            if (additions.length)
                await tx.queueItem.createMany({ data: additions });
            return additions.length;
        });
    }
    async decideRequest(roomId, id, approved) {
        return this.writeQueue(async (tx) => {
            const request = await tx.queueItem.findFirst({ where: { id, roomId, status: 'REQUESTED' } });
            if (!request)
                throw new common_1.NotFoundException('Song request no longer exists');
            if (approved) {
                await tx.queueItem.update({ where: { id }, data: { status: 'PENDING' } });
            }
            else {
                await tx.queueItem.delete({ where: { id } });
            }
        });
    }
    async getNextTrack(roomId, expectedTrackId) {
        return this.writeQueue(async (tx) => {
            const current = await tx.queueItem.findFirst({
                where: { roomId, status: 'PLAYING' },
                orderBy: [{ orderIndex: 'asc' }, { id: 'asc' }],
            });
            if (expectedTrackId !== undefined && (current?.id ?? null) !== expectedTrackId) {
                return undefined;
            }
            if (current) {
                await tx.queueItem.update({
                    where: { id: current.id },
                    data: { status: 'PLAYED', playedAt: new Date() },
                });
            }
            return this.promoteNextTrack(tx, roomId, current?.addedBy);
        });
    }
    async skipTrack(roomId, expectedTrackId) {
        return this.getNextTrack(roomId, expectedTrackId);
    }
    async removeTrack(roomId, queueItemId, actor) {
        return this.writeQueue(async (tx) => {
            const item = await tx.queueItem.findUnique({ where: { id: queueItemId } });
            if (!item || item.roomId !== roomId) {
                throw new common_1.NotFoundException('Queue item not found in this room');
            }
            if (!actor.isHost && (!OPEN_STATUSES.includes(item.status) || item.addedBy !== actor.nickname)) {
                throw new common_1.ForbiddenException('You can only remove your own pending tracks');
            }
            await tx.queueItem.delete({ where: { id: queueItemId } });
            if (item.status === 'PLAYING')
                return this.promoteNextTrack(tx, roomId, item.addedBy);
            return undefined;
        });
    }
    async reorderQueue(roomId, sourceIndex, destinationIndex) {
        if (!Number.isInteger(sourceIndex) || !Number.isInteger(destinationIndex)) {
            throw new common_1.BadRequestException('Invalid reorder indices');
        }
        return this.writeQueue(async (tx) => {
            const pendingItems = await tx.queueItem.findMany({
                where: { roomId, status: 'PENDING' },
                orderBy: [{ orderIndex: 'asc' }, { id: 'asc' }],
            });
            if (sourceIndex < 0 || sourceIndex >= pendingItems.length ||
                destinationIndex < 0 || destinationIndex >= pendingItems.length) {
                throw new common_1.BadRequestException('Invalid reorder indices');
            }
            if (sourceIndex === destinationIndex)
                return pendingItems;
            const [movedItem] = pendingItems.splice(sourceIndex, 1);
            pendingItems.splice(destinationIndex, 0, movedItem);
            for (const [index, item] of pendingItems.entries()) {
                if (item.orderIndex === index)
                    continue;
                await tx.queueItem.update({ where: { id: item.id }, data: { orderIndex: index } });
            }
            return pendingItems;
        });
    }
    async promoteNextTrack(tx, roomId, lastRequester) {
        const room = await tx.room.findUnique({ where: { id: roomId }, select: { fairQueue: true } });
        const where = { roomId, status: 'PENDING' };
        const orderBy = [{ orderIndex: 'asc' }, { id: 'asc' }];
        const next = room?.fairQueue
            ? fairQueueOrder(await tx.queueItem.findMany({ where, orderBy }), await this.getHistory(roomId, tx), lastRequester)[0] ?? null
            : await tx.queueItem.findFirst({ where, orderBy });
        const playing = next && await tx.queueItem.update({
            where: { id: next.id },
            data: { status: 'PLAYING' },
        });
        await tx.room.update({
            where: { id: roomId },
            data: { currentQueueItemId: playing?.id ?? null },
        });
        return playing;
    }
    async writeQueue(operation) {
        for (let attempt = 1;; attempt++) {
            try {
                return await this.prisma.$transaction(operation, { isolationLevel: 'Serializable' });
            }
            catch (error) {
                if (attempt >= 3 || !(error instanceof database_1.Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034') {
                    throw error;
                }
            }
        }
    }
};
exports.QueueService = QueueService;
exports.QueueService = QueueService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], QueueService);
//# sourceMappingURL=queue.service.js.map