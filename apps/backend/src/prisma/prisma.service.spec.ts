import { PrismaService } from './prisma.service';

describe('PrismaService schema synchronization', () => {
  let service: PrismaService;
  let queryRawUnsafe: jest.SpyInstance;
  let executeRawUnsafe: jest.SpyInstance;

  beforeEach(() => {
    service = new PrismaService();
    queryRawUnsafe = jest.spyOn(service, '$queryRawUnsafe');
    executeRawUnsafe = jest.spyOn(service, '$executeRawUnsafe').mockResolvedValue(0);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('detects missing MySQL columns on existing tables and adds them', async () => {
    queryRawUnsafe
      .mockResolvedValueOnce([
        { tableName: 'Room' },
        { tableName: 'QueueItem' },
        { tableName: 'GuestSession' },
      ])
      .mockResolvedValueOnce([
        { tableName: 'Room', columnName: 'id' },
        { tableName: 'Room', columnName: 'code' },
        { tableName: 'Room', columnName: 'hostToken' },
        { tableName: 'QueueItem', columnName: 'id' },
        { tableName: 'GuestSession', columnName: 'id' },
      ]);

    await service.ensureSchema('mysql://user:pass@127.0.0.1:3306/partytube');

    const status = service.getSchemaStatus();
    expect(status.status).toBe('upgraded');
    expect(status.addedColumns).toEqual([
      'Room.displaySessionId',
      'Room.displayLeaseUntil',
      'Room.fairQueue',
      'Room.unlimitedQueue',
      'Room.guestApproval',
      'Room.guestSeek',
      'Room.karaoke',
      'Room.hideVideo',
      'Room.skipIntro',
      'Room.endApplause',
      'Room.skipMode',
      'Room.skipThreshold',
      'QueueItem.requesterId',
      'QueueItem.singer',
      'QueueItem.playbackPosition',
      'QueueItem.playbackPaused',
      'GuestSession.ipHash',
    ]);
    expect(executeRawUnsafe).toHaveBeenCalledTimes(17);
    expect(executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE `Room` ADD COLUMN `fairQueue` BOOLEAN NOT NULL DEFAULT FALSE',
    );
    expect(executeRawUnsafe).toHaveBeenCalledWith(
      'ALTER TABLE `QueueItem` ADD COLUMN `playbackPosition` DOUBLE NULL',
    );
    expect(executeRawUnsafe).toHaveBeenCalledWith(
      "ALTER TABLE `GuestSession` ADD COLUMN `ipHash` VARCHAR(191) NOT NULL DEFAULT ''",
    );
  });

  it('does not alter tables when all MySQL tables and columns already exist', async () => {
    queryRawUnsafe
      .mockResolvedValueOnce([
        { tableName: 'Room' },
        { tableName: 'QueueItem' },
        { tableName: 'GuestSession' },
      ])
      .mockResolvedValueOnce([
        { tableName: 'Room', columnName: 'displaySessionId' },
        { tableName: 'Room', columnName: 'displayLeaseUntil' },
        { tableName: 'Room', columnName: 'fairQueue' },
        { tableName: 'Room', columnName: 'unlimitedQueue' },
        { tableName: 'Room', columnName: 'guestApproval' },
        { tableName: 'Room', columnName: 'guestSeek' },
        { tableName: 'Room', columnName: 'karaoke' },
        { tableName: 'Room', columnName: 'hideVideo' },
        { tableName: 'Room', columnName: 'skipIntro' },
        { tableName: 'Room', columnName: 'endApplause' },
        { tableName: 'Room', columnName: 'skipMode' },
        { tableName: 'Room', columnName: 'skipThreshold' },
        { tableName: 'QueueItem', columnName: 'requesterId' },
        { tableName: 'QueueItem', columnName: 'singer' },
        { tableName: 'QueueItem', columnName: 'playbackPosition' },
        { tableName: 'QueueItem', columnName: 'playbackPaused' },
        { tableName: 'GuestSession', columnName: 'ipHash' },
      ]);

    await service.ensureSchema('mysql://user:pass@127.0.0.1:3306/partytube');

    expect(service.getSchemaStatus()).toEqual({ status: 'ok', addedColumns: [] });
    expect(executeRawUnsafe).not.toHaveBeenCalled();
  });

  it('tolerates MySQL 1060 duplicate column race across workers', async () => {
    queryRawUnsafe
      .mockResolvedValueOnce([
        { tableName: 'Room' },
        { tableName: 'QueueItem' },
        { tableName: 'GuestSession' },
      ])
      .mockResolvedValueOnce([
        { tableName: 'Room', columnName: 'displaySessionId' },
        { tableName: 'Room', columnName: 'displayLeaseUntil' },
        { tableName: 'Room', columnName: 'unlimitedQueue' },
        { tableName: 'Room', columnName: 'guestApproval' },
        { tableName: 'Room', columnName: 'guestSeek' },
        { tableName: 'Room', columnName: 'karaoke' },
        { tableName: 'Room', columnName: 'hideVideo' },
        { tableName: 'Room', columnName: 'skipIntro' },
        { tableName: 'Room', columnName: 'endApplause' },
        { tableName: 'Room', columnName: 'skipMode' },
        { tableName: 'Room', columnName: 'skipThreshold' },
        { tableName: 'QueueItem', columnName: 'requesterId' },
        { tableName: 'QueueItem', columnName: 'singer' },
        { tableName: 'QueueItem', columnName: 'playbackPosition' },
        { tableName: 'QueueItem', columnName: 'playbackPaused' },
        { tableName: 'GuestSession', columnName: 'ipHash' },
      ]);

    executeRawUnsafe.mockRejectedValueOnce(new Error("Duplicate column name 'fairQueue' (1060)"));

    await service.ensureSchema('mysql://user:pass@127.0.0.1:3306/partytube');

    expect(service.getSchemaStatus()).toEqual({ status: 'ok', addedColumns: [] });
  });

  it('creates missing MySQL tables on a fresh database', async () => {
    queryRawUnsafe
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { tableName: 'Room', columnName: 'displaySessionId' },
        { tableName: 'Room', columnName: 'displayLeaseUntil' },
        { tableName: 'Room', columnName: 'fairQueue' },
        { tableName: 'Room', columnName: 'unlimitedQueue' },
        { tableName: 'Room', columnName: 'guestApproval' },
        { tableName: 'Room', columnName: 'guestSeek' },
        { tableName: 'Room', columnName: 'karaoke' },
        { tableName: 'Room', columnName: 'hideVideo' },
        { tableName: 'Room', columnName: 'skipIntro' },
        { tableName: 'Room', columnName: 'endApplause' },
        { tableName: 'Room', columnName: 'skipMode' },
        { tableName: 'Room', columnName: 'skipThreshold' },
        { tableName: 'QueueItem', columnName: 'requesterId' },
        { tableName: 'QueueItem', columnName: 'singer' },
        { tableName: 'QueueItem', columnName: 'playbackPosition' },
        { tableName: 'QueueItem', columnName: 'playbackPaused' },
        { tableName: 'GuestSession', columnName: 'ipHash' },
      ]);

    await service.ensureSchema('mysql://user:pass@127.0.0.1:3306/partytube');

    expect(service.getSchemaStatus()).toEqual({ status: 'ok', addedColumns: [] });
    // 3 CREATE TABLE + 2 FK constraints
    expect(executeRawUnsafe).toHaveBeenCalledTimes(5);
    expect(executeRawUnsafe.mock.calls[0][0]).toContain('CREATE TABLE IF NOT EXISTS `Room`');
    expect(executeRawUnsafe.mock.calls[1][0]).toContain('CREATE TABLE IF NOT EXISTS `QueueItem`');
    expect(executeRawUnsafe.mock.calls[2][0]).toContain('ADD CONSTRAINT `QueueItem_roomId_fkey`');
    expect(executeRawUnsafe.mock.calls[3][0]).toContain('CREATE TABLE IF NOT EXISTS `GuestSession`');
    expect(executeRawUnsafe.mock.calls[4][0]).toContain('ADD CONSTRAINT `GuestSession_roomId_fkey`');
  });

  it('detects and adds missing SQLite columns via PRAGMA table_info', async () => {
    queryRawUnsafe
      .mockResolvedValueOnce([{ name: 'id' }, { name: 'code' }])
      .mockResolvedValueOnce([{ name: 'id' }, { name: 'roomId' }])
      .mockResolvedValueOnce([{ name: 'id' }, { name: 'ipHash' }]);

    await service.ensureSchema('file:./dev.db');

    const status = service.getSchemaStatus();
    expect(status.status).toBe('upgraded');
    expect(status.addedColumns).toContain('Room.fairQueue');
    expect(status.addedColumns).toContain('QueueItem.singer');
    expect(status.addedColumns).not.toContain('GuestSession.ipHash');
  });

  it('records error status without crashing when database inspection fails', async () => {
    queryRawUnsafe.mockRejectedValueOnce(new Error('Access denied for user'));

    await expect(
      service.ensureSchema('mysql://user:pass@127.0.0.1:3306/partytube'),
    ).resolves.toBeUndefined();

    expect(service.getSchemaStatus()).toEqual({
      status: 'error',
      addedColumns: [],
      error: 'Access denied for user',
    });
  });
});
