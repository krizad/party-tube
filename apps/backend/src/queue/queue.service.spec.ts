import { Test, TestingModule } from '@nestjs/testing';
import { fairQueueOrder, QueueService } from './queue.service';
import { PrismaService } from '../prisma/prisma.service';
import { BadRequestException } from '@nestjs/common';

describe('QueueService', () => {
  let service: QueueService;
  let prisma: PrismaService;

  const mockPrismaService = {
    room: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    queueItem: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      createMany: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    $transaction: jest.fn((callback) => callback(mockPrismaService)),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        QueueService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    service = module.get<QueueService>(QueueService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getHistory', () => {
    it('should return up to 50 played tracks ordered by playedAt desc', async () => {
      const mockHistory = [
        { id: 'track-1', title: 'Song 1', status: 'PLAYED' },
        { id: 'track-2', title: 'Song 2', status: 'PLAYED' },
      ];
      mockPrismaService.queueItem.findMany.mockResolvedValue(mockHistory);

      const history = await service.getHistory('room-1');

      expect(history).toEqual(mockHistory);
      expect(mockPrismaService.queueItem.findMany).toHaveBeenCalledWith({
        where: { roomId: 'room-1', status: 'PLAYED' },
        orderBy: { playedAt: 'desc' },
        take: 50,
      });
    });
  });

  describe('addTrack', () => {
    it('should add a track to the end of the queue with correct orderIndex', async () => {
      mockPrismaService.room.findUnique.mockResolvedValue({ id: 'room-1', code: 'ABC123' });
      mockPrismaService.queueItem.findFirst
        .mockResolvedValueOnce(null) // no duplicate
        .mockResolvedValueOnce({ orderIndex: 2 }); // last item orderIndex
      mockPrismaService.queueItem.count.mockResolvedValue(1); // 1 active song
      mockPrismaService.queueItem.create.mockResolvedValue({
        id: 'item-1',
        roomId: 'room-1',
        videoId: 'vid123',
        title: 'Song A',
        thumbnailUrl: 'https://img.jpg',
        channelTitle: 'Artist',
        durationSeconds: 180,
        addedBy: 'Bob',
        status: 'PENDING',
        orderIndex: 3,
      });

      const result = await service.addTrack('room-1', {
        videoId: 'vid123',
        title: 'Song A',
        thumbnailUrl: 'https://img.jpg',
        channelTitle: 'Artist',
        durationSeconds: 180,
        addedBy: 'Bob',
      });

      expect(result.orderIndex).toBe(3);
      expect(mockPrismaService.queueItem.create).toHaveBeenCalled();
    });

    it('should reject duplicate song if already PENDING in room', async () => {
      mockPrismaService.room.findUnique.mockResolvedValue({ id: 'room-1', code: 'ABC123' });
      mockPrismaService.queueItem.findFirst.mockResolvedValueOnce({ id: 'existing-item', status: 'PENDING' });

      await expect(
        service.addTrack('room-1', {
          videoId: 'vid123',
          title: 'Song A',
          thumbnailUrl: 'https://img.jpg',
          channelTitle: 'Artist',
          durationSeconds: 180,
          addedBy: 'Bob',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject if guest exceeds quota of 5 pending songs', async () => {
      mockPrismaService.room.findUnique.mockResolvedValue({ id: 'room-1', code: 'ABC123' });
      mockPrismaService.queueItem.findFirst.mockResolvedValueOnce(null); // no duplicate
      mockPrismaService.queueItem.count.mockResolvedValueOnce(5); // already 5 pending

      await expect(
        service.addTrack('room-1', {
          videoId: 'vid123',
          title: 'Song A',
          thumbnailUrl: 'https://img.jpg',
          channelTitle: 'Artist',
          durationSeconds: 180,
          addedBy: 'Bob',
          isHost: false,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should allow host to add songs even if above quota', async () => {
      mockPrismaService.room.findUnique.mockResolvedValue({ id: 'room-1', code: 'ABC123' });
      mockPrismaService.queueItem.findFirst
        .mockResolvedValueOnce(null) // no duplicate
        .mockResolvedValueOnce({ orderIndex: 10 }); // last item
      mockPrismaService.queueItem.create.mockResolvedValue({
        id: 'host-item',
        orderIndex: 11,
        status: 'PENDING',
      });

      const res = await service.addTrack('room-1', {
        videoId: 'vid456',
        title: 'Song Host',
        thumbnailUrl: 'https://img.jpg',
        channelTitle: 'Artist',
        durationSeconds: 180,
        addedBy: 'Host (TV)',
        isHost: true,
      });

      expect(res.orderIndex).toBe(11);
    });
  });

  describe('getNextTrack', () => {
    it('should transition current track to PLAYED and next track to PLAYING', async () => {
      mockPrismaService.queueItem.findFirst
        .mockResolvedValueOnce({ id: 'current-1', status: 'PLAYING' })
        .mockResolvedValueOnce({ id: 'next-1', status: 'PENDING', orderIndex: 0 });

      mockPrismaService.queueItem.update.mockResolvedValueOnce({ id: 'current-1', status: 'PLAYED' });
      mockPrismaService.queueItem.update.mockResolvedValueOnce({ id: 'next-1', status: 'PLAYING' });
      mockPrismaService.room.update.mockResolvedValue({ id: 'room-1', currentQueueItemId: 'next-1' });

      const nextTrack = await service.getNextTrack('room-1');

      expect(nextTrack?.id).toBe('next-1');
    });
  });
  it('does not advance when starting an already playing queue', async () => {
    mockPrismaService.queueItem.findFirst.mockResolvedValueOnce({ id: 'playing' });

    await expect(service.getNextTrack('room-1', null)).resolves.toBeUndefined();
    expect(mockPrismaService.queueItem.update).not.toHaveBeenCalled();
  });

  it('ignores an end notification for a song that has already changed', async () => {
    mockPrismaService.queueItem.findFirst.mockResolvedValueOnce({ id: 'playing' });

    await expect(service.getNextTrack('room-1', 'previous')).resolves.toBeUndefined();
    expect(mockPrismaService.queueItem.update).not.toHaveBeenCalled();
  });

  it('prevents a guest from removing another guest’s queued track', async () => {
    mockPrismaService.queueItem.findUnique.mockResolvedValueOnce({
      id: 'pending', roomId: 'room-1', status: 'PENDING', addedBy: 'Bob', requesterId: 'another-bob',
    });

    await expect(service.removeTrack('room-1', 'pending', { isHost: false, requesterId: 'bob-id' }))
      .rejects.toThrow('You can only remove your own pending tracks');
    expect(mockPrismaService.queueItem.delete).not.toHaveBeenCalled();
  });

  it('rotates duplicate names by identity even after a rename', () => {
    const song = (requesterId: string, addedBy = 'Bob') => ({ requesterId, addedBy });
    expect(fairQueueOrder([song('a'), song('a', 'New name'), song('b')], [], 'a')
      .map(item => item.requesterId)).toEqual(['b', 'a', 'a']);
  });

  it('includes older plays and repeat tracks in the recap without counting Auto DJ as a person', async () => {
    const song = { videoId: 'v', title: 'Song', addedBy: 'A', requesterId: '1' };
    mockPrismaService.queueItem.findMany.mockResolvedValueOnce([
      ...Array(50).fill(song), { ...song, requesterId: '2' },
      { videoId: 'auto', title: 'DJ', addedBy: 'Auto DJ', requesterId: null },
    ]);
    expect(await service.recap('r')).toEqual({
      total: 52, unique: 2, requesters: 2, favorites: [{ title: 'Song', plays: 51 }],
      videoIds: ['auto', 'v'],
    });
    expect(mockPrismaService.queueItem.findMany.mock.calls[0][0].take).toBeUndefined();
  });

  it('never replaces a pending song with Auto DJ', async () => {
    mockPrismaService.queueItem.findFirst.mockResolvedValueOnce({ status: 'PENDING' });
    expect(await service.startFallback('r', {
      title: 'Test', videoId: 'track', addedBy: 'Auto DJ', thumbnailUrl: '', channelTitle: '', durationSeconds: 120,
    })).toBeUndefined();
    expect(mockPrismaService.queueItem.create).not.toHaveBeenCalled();
  });

  it('does not let undo exceed the per-identity quota', async () => {
    mockPrismaService.room.findUnique.mockResolvedValueOnce({ unlimitedQueue: false });
    mockPrismaService.queueItem.count.mockResolvedValueOnce(0).mockResolvedValueOnce(5);
    const song = {
      roomId: 'r', id: 'i', requesterId: 'abc', addedBy: 'A', videoId: 'track', title: 'Test',
      thumbnailUrl: '', channelTitle: '', durationSeconds: 120, singer: null, status: 'REQUESTED',
      orderIndex: 1, createdAt: new Date(), playedAt: null, playbackPosition: null, playbackPaused: null,
    };
    await expect(service.undoRemoval(song)).rejects.toThrow(BadRequestException);
    expect(mockPrismaService.queueItem.create).not.toHaveBeenCalled();
  });

  it('bypasses the per-identity quota for addTrack and undoRemoval when unlimitedQueue is enabled', async () => {
    mockPrismaService.room.findUnique.mockResolvedValueOnce({ unlimitedQueue: true, guestApproval: false, karaoke: false });
    mockPrismaService.queueItem.findFirst.mockResolvedValueOnce({ orderIndex: 9 });
    mockPrismaService.queueItem.create.mockResolvedValueOnce({ id: 'created' });
    await service.addTrack('room-1', {
      videoId: 'dQw4w9WgXcQ', title: 'Unlimited Song', thumbnailUrl: '', channelTitle: 'Artist',
      durationSeconds: 120, addedBy: 'Guest', requesterId: 'guest-1', isHost: false,
    });
    expect(mockPrismaService.queueItem.count).not.toHaveBeenCalled();
    expect(mockPrismaService.queueItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: 'PENDING', orderIndex: 10 }),
    });

    mockPrismaService.room.findUnique.mockResolvedValueOnce({ unlimitedQueue: true });
    const song = {
      roomId: 'r', id: 'i', requesterId: 'abc', addedBy: 'A', videoId: 'track', title: 'Test',
      thumbnailUrl: '', channelTitle: '', durationSeconds: 120, singer: null, status: 'PENDING',
      orderIndex: 1, createdAt: new Date(), playedAt: null, playbackPosition: null, playbackPaused: null,
    };
    mockPrismaService.queueItem.create.mockResolvedValueOnce(song);
    await expect(service.undoRemoval(song)).resolves.toEqual(song);
    expect(mockPrismaService.queueItem.count).not.toHaveBeenCalled();
  });

  it('allows duplicate videoId in addTrack when unlimitedQueue is enabled', async () => {
    mockPrismaService.room.findUnique.mockResolvedValueOnce({ unlimitedQueue: true, guestApproval: false, karaoke: false });
    mockPrismaService.queueItem.findFirst.mockResolvedValueOnce({ orderIndex: 3 });
    mockPrismaService.queueItem.create.mockResolvedValueOnce({ id: 'dup-created' });
    await service.addTrack('room-1', {
      videoId: 'dQw4w9WgXcQ', title: 'Duplicate Song', thumbnailUrl: '', channelTitle: 'Artist',
      durationSeconds: 120, addedBy: 'Guest', requesterId: 'guest-1', isHost: false,
    });
    expect(mockPrismaService.queueItem.findFirst).toHaveBeenCalledTimes(1);
    expect(mockPrismaService.queueItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ videoId: 'dQw4w9WgXcQ', status: 'PENDING', orderIndex: 4 }),
    });
  });

  it('shuffles pending items and persists new orderIndex values', async () => {
    const items = [
      { id: 'a', orderIndex: 0 },
      { id: 'b', orderIndex: 1 },
      { id: 'c', orderIndex: 2 },
    ];
    mockPrismaService.queueItem.findMany.mockResolvedValueOnce([...items]);
    mockPrismaService.queueItem.update.mockResolvedValue({});
    const result = await service.shuffleQueue('room-1');
    expect(result.map((i) => i.id).sort()).toEqual(['a', 'b', 'c']);
    expect(result.map((i) => i.id)).not.toEqual(['a', 'b', 'c']);
    expect(mockPrismaService.queueItem.update).toHaveBeenCalled();
  });

  it('clears only PENDING items in clearQueue and returns the deleted count', async () => {
    mockPrismaService.queueItem.deleteMany = jest.fn().mockResolvedValueOnce({ count: 4 });
    await expect(service.clearQueue('room-1')).resolves.toBe(4);
    expect(mockPrismaService.queueItem.deleteMany).toHaveBeenCalledWith({
      where: { roomId: 'room-1', status: 'PENDING' },
    });
  });

  it('rejects fractional reorder indices before accessing the database', async () => {
    await expect(service.reorderQueue('room-1', 0.5, 1)).rejects.toThrow(BadRequestException);
    expect(mockPrismaService.$transaction).not.toHaveBeenCalled();
  });

  it('rotates requesters while preserving each requester’s track order', () => {
    const pending = [
      { addedBy: 'A', title: 'A1' }, { addedBy: 'A', title: 'A2' },
      { addedBy: 'B', title: 'B1' }, { addedBy: 'C', title: 'C1' },
    ];
    expect(fairQueueOrder(pending, [], 'A').map((track) => track.title))
      .toEqual(['B1', 'C1', 'A1', 'A2']);
    expect(fairQueueOrder(pending, [{ addedBy: 'A' }, { addedBy: 'B' }]).map((track) => track.title))
      .toEqual(['C1', 'B1', 'A1', 'A2']);
  });

  it('holds guest requests for approval and stores the singer in karaoke mode', async () => {
    mockPrismaService.room.findUnique.mockResolvedValueOnce({ guestApproval: true, karaoke: true });
    mockPrismaService.queueItem.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    mockPrismaService.queueItem.count.mockResolvedValueOnce(0);
    await service.addTrack('room-1', {
      videoId: 'dQw4w9WgXcQ', title: 'Song', thumbnailUrl: '', channelTitle: 'Artist',
      durationSeconds: 90, addedBy: 'Guest', singer: 'Singer',
    });
    expect(mockPrismaService.queueItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: 'REQUESTED', singer: 'Singer' }),
    });
  });

  it('promotes only an outstanding request when the host approves it', async () => {
    mockPrismaService.queueItem.findFirst.mockResolvedValueOnce({ id: 'request' });
    await service.decideRequest('room-1', 'request', true);
    expect(mockPrismaService.queueItem.update).toHaveBeenCalledWith({
      where: { id: 'request' }, data: { status: 'PENDING' },
    });
  });

  it('queues an entire playlist while skipping playing/queued duplicates and preserving requester metadata', async () => {
    mockPrismaService.queueItem.findMany.mockResolvedValueOnce([{ videoId: 'dQw4w9WgXcQ' }]);
    mockPrismaService.queueItem.findFirst.mockResolvedValueOnce({ orderIndex: 4 });
    mockPrismaService.queueItem.createMany.mockResolvedValueOnce({ count: 2 });

    const count = await service.restorePlaylist(
      'room-1',
      [
        { videoId: 'dQw4w9WgXcQ', title: 'Playing Now', thumbnailUrl: '', channelTitle: 'A', durationSeconds: 180, addedBy: 'Guest' },
        { videoId: '2dSGCzeuPlA', title: 'Track 1', thumbnailUrl: '', channelTitle: 'B', durationSeconds: 200, addedBy: 'Guest' },
        { videoId: '2dSGCzeuPlA', title: 'Track 1 Dup', thumbnailUrl: '', channelTitle: 'B', durationSeconds: 200, addedBy: 'Guest' },
        { videoId: 'K4DyBUG242c', title: 'Track 2', thumbnailUrl: '', channelTitle: 'C', durationSeconds: 210, addedBy: 'Guest' },
      ],
      false,
      { addedBy: 'Mint', requesterId: 'req-mint', status: 'PENDING' },
    );

    expect(count).toBe(2);
    expect(mockPrismaService.queueItem.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ videoId: '2dSGCzeuPlA', addedBy: 'Mint', requesterId: 'req-mint', status: 'PENDING', orderIndex: 5 }),
        expect.objectContaining({ videoId: 'K4DyBUG242c', addedBy: 'Mint', requesterId: 'req-mint', status: 'PENDING', orderIndex: 6 }),
      ],
    });
  });

});
