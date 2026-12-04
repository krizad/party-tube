import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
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

const MAX_PENDING_PER_GUEST = 5;
const OPEN_STATUSES = ['PENDING', 'REQUESTED'];

export function fairQueueOrder<T extends { addedBy: string }>(
  pending: T[], recentTracks: { addedBy: string }[], lastRequester?: string,
): T[] {
  const lastTurn = new Map<string, number>();
  [...recentTracks].reverse().forEach((track, index) => lastTurn.set(track.addedBy, index));
  if (lastRequester) lastTurn.set(lastRequester, recentTracks.length);

  const byRequester = new Map<string, T[]>();
  for (const track of pending) {
    const tracks = byRequester.get(track.addedBy) ?? [];
    tracks.push(track);
    byRequester.set(track.addedBy, tracks);
  }

  const groups = [...byRequester.entries()].sort(([first], [second]) =>
    (lastTurn.get(first) ?? -1) - (lastTurn.get(second) ?? -1),
  );
  const ordered: T[] = [];
  const rounds = Math.max(0, ...groups.map(([, tracks]) => tracks.length));
  for (let round = 0; round < rounds; round++) {
    for (const [, tracks] of groups) {
      if (tracks[round]) ordered.push(tracks[round]);
    }
  }
  return ordered;
}

@Injectable()
export class QueueService {
  constructor(private readonly prisma: PrismaService) {}

  async getQueue(roomId: string) {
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

  async getHistory(roomId: string, database: Prisma.TransactionClient = this.prisma) {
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

  async getCurrentTrack(roomId: string) {
    return this.prisma.queueItem.findFirst({
      where: {
        roomId,
        status: 'PLAYING',
      },
      orderBy: [{ orderIndex: 'asc' }, { id: 'asc' }],
    });
  }

  async addTrack(roomId: string, input: AddTrackInput) {
    return this.writeQueue(async (tx) => {
      const room = await tx.room.findUnique({
        where: { id: roomId },
      });

      if (!room) {
        throw new NotFoundException('Room not found');
      }

      // 1. Duplicate check (Q3 & Q6): Check if video is already PENDING
      const existingPending = await tx.queueItem.findFirst({
        where: {
          roomId,
          videoId: input.videoId,
          status: { in: OPEN_STATUSES },
        },
      });

      if (existingPending) {
        throw new BadRequestException(`"${input.title}" is already in the queue!`);
      }

      // 2. Fairness Quota check (Q1 & Q5): Max 5 pending songs per guest (Host exempt)
      if (!input.isHost) {
        const pendingCount = await tx.queueItem.count({
          where: {
            roomId,
            addedBy: input.addedBy,
            status: { in: OPEN_STATUSES },
          },
        });

        if (pendingCount >= MAX_PENDING_PER_GUEST) {
          throw new BadRequestException(
            `You have reached the maximum quota of ${MAX_PENDING_PER_GUEST} pending songs! Please wait for your songs to play before adding more.`,
          );
        }
      }

      // Find the highest orderIndex in the room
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

  async restorePlaylist(roomId: string, tracks: AddTrackInput[], karaoke: boolean) {
    return this.writeQueue(async (tx) => {
      const queued = await tx.queueItem.findMany({
        where: { roomId, status: { in: OPEN_STATUSES } },
        select: { videoId: true },
      });
      const seen = new Set(queued.map((track) => track.videoId));
      const last = await tx.queueItem.findFirst({ where: { roomId }, orderBy: { orderIndex: 'desc' } });
      const additions: Prisma.QueueItemCreateManyInput[] = [];
      for (const track of tracks) {
        if (seen.has(track.videoId)) continue;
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
      if (additions.length) await tx.queueItem.createMany({ data: additions });
      return additions.length;
    });
  }

  async decideRequest(roomId: string, id: string, approved: boolean) {
    return this.writeQueue(async (tx) => {
      const request = await tx.queueItem.findFirst({ where: { id, roomId, status: 'REQUESTED' } });
      if (!request) throw new NotFoundException('Song request no longer exists');
      if (approved) {
        await tx.queueItem.update({ where: { id }, data: { status: 'PENDING' } });
      } else {
        await tx.queueItem.delete({ where: { id } });
      }
    });
  }

  // null means only start an idle queue. A track ID makes a late notification a no-op.
  async getNextTrack(roomId: string, expectedTrackId?: string | null) {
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

  async skipTrack(roomId: string, expectedTrackId?: string) {
    return this.getNextTrack(roomId, expectedTrackId);
  }

  async removeTrack(roomId: string, queueItemId: string, actor: { isHost: boolean; nickname: string }) {
    return this.writeQueue(async (tx) => {
      const item = await tx.queueItem.findUnique({ where: { id: queueItemId } });
      if (!item || item.roomId !== roomId) {
        throw new NotFoundException('Queue item not found in this room');
      }
      if (!actor.isHost && (!OPEN_STATUSES.includes(item.status) || item.addedBy !== actor.nickname)) {
        throw new ForbiddenException('You can only remove your own pending tracks');
      }

      await tx.queueItem.delete({ where: { id: queueItemId } });
      if (item.status === 'PLAYING') return this.promoteNextTrack(tx, roomId, item.addedBy);
      return undefined;
    });
  }

  async reorderQueue(roomId: string, sourceIndex: number, destinationIndex: number) {
    if (!Number.isInteger(sourceIndex) || !Number.isInteger(destinationIndex)) {
      throw new BadRequestException('Invalid reorder indices');
    }

    return this.writeQueue(async (tx) => {
      const pendingItems = await tx.queueItem.findMany({
        where: { roomId, status: 'PENDING' },
        orderBy: [{ orderIndex: 'asc' }, { id: 'asc' }],
      });
      if (sourceIndex < 0 || sourceIndex >= pendingItems.length ||
          destinationIndex < 0 || destinationIndex >= pendingItems.length) {
        throw new BadRequestException('Invalid reorder indices');
      }
      if (sourceIndex === destinationIndex) return pendingItems;

      const [movedItem] = pendingItems.splice(sourceIndex, 1);
      pendingItems.splice(destinationIndex, 0, movedItem);
      for (const [index, item] of pendingItems.entries()) {
        if (item.orderIndex === index) continue;
        await tx.queueItem.update({ where: { id: item.id }, data: { orderIndex: index } });
      }
      return pendingItems;
    });
  }

  private async promoteNextTrack(tx: Prisma.TransactionClient, roomId: string, lastRequester?: string) {
    const room = await tx.room.findUnique({ where: { id: roomId }, select: { fairQueue: true } });
    const where = { roomId, status: 'PENDING' };
    const orderBy = [{ orderIndex: 'asc' as const }, { id: 'asc' as const }];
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

  private async writeQueue<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(operation, { isolationLevel: 'Serializable' });
      } catch (error) {
        if (attempt >= 3 || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034') {
          throw error;
        }
      }
    }
  }
}
