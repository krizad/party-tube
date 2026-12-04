import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppLogger } from './app.logger';

describe('AppLogger', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'partytube-logger-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('writes formatted timestamped logs with pid to party-tube.log when enabled', () => {
    const logger = new AppLogger({
      logDirectory: tempDir,
      logToFile: true,
    });

    logger.log('[ROOM] created', 'RoomsService');

    const logPath = join(tempDir, 'party-tube.log');
    expect(logger.getLogPath()).toBe(logPath);
    expect(logger.getRetentionDays()).toBe(7);
    expect(logger.isFileLoggingEnabled()).toBe(true);
    expect(existsSync(logPath)).toBe(true);

    const content = readFileSync(logPath, 'utf-8');
    expect(content).toContain(`[pid:${process.pid}] [LOG] [ROOM] created RoomsService`);
  });

  it('disables file logging by default inside test environment unless logToFile is true', () => {
    const logger = new AppLogger({ logDirectory: tempDir });
    logger.log('should stay console-only in jest');

    expect(logger.isFileLoggingEnabled()).toBe(false);
    expect(existsSync(join(tempDir, 'party-tube.log'))).toBe(false);
  });

  it('rolls over daily across Asia/Bangkok midnight and archives with YYYY-MM-DD', () => {
    let currentTime = new Date('2026-12-04T23:59:00+07:00').getTime();
    const logger = new AppLogger({
      logDirectory: tempDir,
      logToFile: true,
      now: () => currentTime,
    });

    logger.log('day-one-entry');
    expect(existsSync(join(tempDir, 'party-tube.log'))).toBe(true);

    // Cross Bangkok midnight (00:01+07:00)
    currentTime = new Date('2026-12-05T00:01:00+07:00').getTime();
    logger.log('day-two-entry');

    const archived = join(tempDir, 'party-tube.log.2026-12-04');
    const active = join(tempDir, 'party-tube.log');

    expect(existsSync(archived)).toBe(true);
    expect(readFileSync(archived, 'utf-8')).toContain('day-one-entry');
    expect(readFileSync(active, 'utf-8')).toContain('day-two-entry');
    expect(readFileSync(active, 'utf-8')).not.toContain('day-one-entry');
  });

  it('enforces strict 7-day retention (active day 0 + 6 archive days kept, age >= 7 deleted)', () => {
    const dayDatesToKeep = [
      '2026-12-09',
      '2026-12-08',
      '2026-12-07',
      '2026-12-06',
      '2026-12-05',
      '2026-12-04',
    ];
    const dayDatesToDelete = ['2026-12-03', '2026-12-02'];

    for (const d of [...dayDatesToKeep, ...dayDatesToDelete]) {
      writeFileSync(join(tempDir, `party-tube.log.${d}`), `archive ${d}\n`);
    }

    const nowMs = new Date('2026-12-10T10:00:00+07:00').getTime();
    const logger = new AppLogger({
      logDirectory: tempDir,
      logToFile: true,
      retentionDays: 7,
      now: () => nowMs,
    });

    logger.log('today-entry');

    expect(existsSync(join(tempDir, 'party-tube.log'))).toBe(true);
    for (const d of dayDatesToKeep) {
      expect(existsSync(join(tempDir, `party-tube.log.${d}`))).toBe(true);
    }
    for (const d of dayDatesToDelete) {
      expect(existsSync(join(tempDir, `party-tube.log.${d}`))).toBe(false);
    }
  });

  it('rotates by maxSizeBytes on the same day and enforces maxFiles', () => {
    const nowMs = new Date('2026-12-04T12:00:00+07:00').getTime();
    const logger = new AppLogger({
      logDirectory: tempDir,
      logToFile: true,
      maxSizeBytes: 90,
      maxFiles: 2,
      now: () => nowMs,
    });

    logger.log('first message long enough to trigger rotation 12345678901234567890');
    logger.log('second message long enough to trigger rotation 12345678901234567890');
    logger.log('third message long enough to trigger rotation 12345678901234567890');
    logger.log('fourth message stays active');

    expect(existsSync(join(tempDir, 'party-tube.log'))).toBe(true);
    expect(existsSync(join(tempDir, 'party-tube.log.2026-12-04.1'))).toBe(false);
    expect(existsSync(join(tempDir, 'party-tube.log.2026-12-04.2'))).toBe(true);
    expect(existsSync(join(tempDir, 'party-tube.log.2026-12-04.3'))).toBe(true);
  });

  it('logs Error stack traces and Prisma error code/meta details', () => {
    const logger = new AppLogger({
      logDirectory: tempDir,
      logToFile: true,
    });

    const prismaError = Object.assign(new Error('The column `Room.fairQueue` does not exist'), {
      code: 'P2022',
      meta: { column: 'Room.fairQueue' },
    });

    logger.error('[HTTP] POST /api/rooms -> 500', prismaError);

    const content = readFileSync(join(tempDir, 'party-tube.log'), 'utf-8');
    expect(content).toContain('[ERROR] [HTTP] POST /api/rooms -> 500');
    expect(content).toContain('The column `Room.fairQueue` does not exist');
    expect(content).toContain('code=P2022');
    expect(content).toContain('meta={"column":"Room.fairQueue"}');
  });

  it('filters debug logs unless minLevel is debug', () => {
    const infoLogger = new AppLogger({
      logDirectory: tempDir,
      logToFile: true,
      minLevel: 'log',
    });
    infoLogger.debug('hidden debug detail');
    expect(existsSync(join(tempDir, 'party-tube.log'))).toBe(false);

    const debugLogger = new AppLogger({
      logDirectory: tempDir,
      logToFile: true,
      minLevel: 'debug',
    });
    debugLogger.debug('visible debug detail');
    const content = readFileSync(join(tempDir, 'party-tube.log'), 'utf-8');
    expect(content).toContain('[DEBUG] visible debug detail');
  });
});
