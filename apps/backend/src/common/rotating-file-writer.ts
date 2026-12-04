// Pure-JS unbuffered rotating file writer for Plesk Shared Hosting (Passenger)
// - Uses fs.appendFileSync so Plesk Log Browser ("Start real-time updates") sees lines immediately
// - Uses atomic linkSync + unlinkSync to avoid race conditions across Passenger workers during daily rollover (Asia/Bangkok)
// - Fail-open: if writing or directory creation fails, warns once to stderr and keeps stdout logging active
import * as fs from 'node:fs';
import * as path from 'node:path';

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface RotatingFileWriterOptions {
  filePath: string;
  retentionDays: number;
  maxSizeBytes: number;
  maxFiles: number;
  now?: () => number;
  stderr?: { write(chunk: string): unknown };
}

export interface ArchiveEntry {
  fileName: string;
  fullPath: string;
  date: string;
  dayNumber: number;
  seq: number;
}

export function getBangkokDateString(now: Date | number = Date.now()): string {
  const ms = typeof now === 'number' ? now : now.getTime();
  const bkk = new Date(ms + BANGKOK_OFFSET_MS);
  const year = bkk.getUTCFullYear();
  const month = String(bkk.getUTCMonth() + 1).padStart(2, '0');
  const day = String(bkk.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function dateStringToDayNumber(dateStr: string): number {
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

export function parseArchiveFilename(
  fileName: string,
  baseName: string,
): { date: string; dayNumber: number; seq: number } | null {
  const prefix = `${baseName}.`;
  if (!fileName.startsWith(prefix)) return null;

  const suffix = fileName.slice(prefix.length);
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:\.([1-9]\d*))?$/.exec(suffix);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const utcCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    utcCheck.getUTCFullYear() !== year ||
    utcCheck.getUTCMonth() !== month - 1 ||
    utcCheck.getUTCDate() !== day
  ) {
    return null;
  }

  return {
    date: `${match[1]}-${match[2]}-${match[3]}`,
    dayNumber: Math.floor(utcCheck.getTime() / DAY_MS),
    seq: match[4] ? Number(match[4]) : 0,
  };
}

function isErrno(err: unknown, code: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === code
  );
}

export class RotatingFileWriter {
  public readonly filePath: string;
  private readonly dir: string;
  private readonly baseName: string;
  private readonly retentionDays: number;
  private readonly maxSizeBytes: number;
  private readonly maxFiles: number;
  private readonly now: () => number;
  private readonly usesCustomClock: boolean;
  private readonly stderr: { write(chunk: string): unknown };

  private activeDate: string;
  private disabled = false;
  private warned = false;

  constructor(options: RotatingFileWriterOptions) {
    this.filePath = path.resolve(options.filePath);
    this.dir = path.dirname(this.filePath);
    this.baseName = path.basename(this.filePath);
    this.retentionDays = options.retentionDays;
    this.maxSizeBytes = options.maxSizeBytes;
    this.maxFiles = options.maxFiles;
    this.usesCustomClock = typeof options.now === 'function';
    this.now = options.now ?? Date.now;
    this.stderr = options.stderr ?? process.stderr;
    this.activeDate = getBangkokDateString(this.now());

    this.initialize();
  }

  public isDisabled(): boolean {
    return this.disabled;
  }

  public write(chunk: string): void {
    if (this.disabled) return;

    try {
      const today = getBangkokDateString(this.now());
      const chunkBytes = Buffer.byteLength(chunk, 'utf8');

      // 1. Daily rollover (Asia/Bangkok UTC+7)
      if (today !== this.activeDate) {
        this.handleDailyBoundary(today);
      }

      // 2. Size cap rollover (LOG_MAX_SIZE_MB)
      const stat = this.safeStat(this.filePath);
      if (stat && stat.size > 0 && stat.size + chunkBytes > this.maxSizeBytes) {
        this.rotateFile(today, 'size');
      }

      // 3. Unbuffered append — recreate directory if removed while running
      try {
        fs.appendFileSync(this.filePath, chunk, 'utf8');
      } catch (err) {
        if (isErrno(err, 'ENOENT')) {
          fs.mkdirSync(this.dir, { recursive: true });
          fs.appendFileSync(this.filePath, chunk, 'utf8');
        } else {
          throw err;
        }
      }

      this.activeDate = today;
    } catch (err) {
      this.failOpen(err);
    }
  }

  private initialize(): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true });

      const today = getBangkokDateString(this.now());
      const stat = this.safeStat(this.filePath);
      if (stat && stat.isFile() && stat.size > 0) {
        const fileDate = getBangkokDateString(stat.mtimeMs);
        if (fileDate !== today) {
          this.rotateFile(fileDate, 'daily');
        }
      }

      this.activeDate = today;
      this.pruneArchives(today);
    } catch (err) {
      this.failOpen(err);
    }
  }

  private handleDailyBoundary(today: string): void {
    const stat = this.safeStat(this.filePath);
    if (!stat || stat.size === 0) {
      this.activeDate = today;
      return;
    }

    // Multi-worker guard: if another Passenger worker already rotated the previous day's log
    if (!this.usesCustomClock) {
      const fileDate = getBangkokDateString(stat.mtimeMs);
      if (fileDate === today && this.hasArchiveForDate(this.activeDate)) {
        this.activeDate = today;
        return;
      }
    }

    this.rotateFile(this.activeDate, 'daily');
    this.activeDate = today;
  }

  private hasArchiveForDate(date: string): boolean {
    return this.listOwnArchives().some((entry) => entry.date === date);
  }

  private rotateFile(archiveDate: string, reason: 'daily' | 'size'): void {
    const srcStat = this.safeStat(this.filePath);
    if (!srcStat || srcStat.size === 0) return;

    const sameDateArchives = this.listOwnArchives().filter((a) => a.date === archiveDate);
    const maxSeqForDate = sameDateArchives.reduce((max, a) => Math.max(max, a.seq), 0);
    const hasBaseArchive = sameDateArchives.some((a) => a.seq === 0);

    const startSeq =
      reason === 'daily' && !hasBaseArchive && sameDateArchives.length === 0
        ? 0
        : maxSeqForDate + 1;

    for (let attempt = 0; attempt < 1000; attempt++) {
      const seq = startSeq + attempt;
      const targetPath =
        seq === 0 ? `${this.filePath}.${archiveDate}` : `${this.filePath}.${archiveDate}.${seq}`;

      try {
        fs.linkSync(this.filePath, targetPath);
        try {
          fs.unlinkSync(this.filePath);
        } catch (unlinkErr) {
          if (!isErrno(unlinkErr, 'ENOENT')) {
            throw unlinkErr;
          }
        }
        this.pruneArchives(getBangkokDateString(this.now()));
        return;
      } catch (err) {
        if (isErrno(err, 'ENOENT')) {
          // Another worker already moved the active file
          return;
        }
        if (isErrno(err, 'EEXIST')) {
          const dstStat = this.safeStat(targetPath);
          if (
            dstStat &&
            srcStat.ino > 0 &&
            dstStat.ino === srcStat.ino &&
            dstStat.dev === srcStat.dev
          ) {
            // Another worker just linked the same inode to this archive
            return;
          }
          continue;
        }
        if (
          isErrno(err, 'EXDEV') ||
          isErrno(err, 'EPERM') ||
          isErrno(err, 'ENOTSUP') ||
          isErrno(err, 'ENOSYS')
        ) {
          // Fallback for filesystems that do not support hard links
          if (!fs.existsSync(targetPath)) {
            try {
              fs.renameSync(this.filePath, targetPath);
              this.pruneArchives(getBangkokDateString(this.now()));
            } catch (renameErr) {
              if (!isErrno(renameErr, 'ENOENT')) {
                throw renameErr;
              }
            }
            return;
          }
          continue;
        }
        throw err;
      }
    }
  }

  public pruneArchives(todayDate: string = getBangkokDateString(this.now())): void {
    try {
      const todayDayNumber = dateStringToDayNumber(todayDate);
      const archives = this.listOwnArchives();
      const remaining: ArchiveEntry[] = [];

      // Keep strict N-day retention inclusive of today (day 0 = active log, days 1..(N-1) = archives)
      for (const archive of archives) {
        const ageDays = todayDayNumber - archive.dayNumber;
        if (ageDays >= this.retentionDays) {
          this.safeUnlink(archive.fullPath);
        } else {
          remaining.push(archive);
        }
      }

      if (remaining.length > this.maxFiles) {
        const excessCount = remaining.length - this.maxFiles;
        for (let i = 0; i < excessCount; i++) {
          this.safeUnlink(remaining[i].fullPath);
        }
      }
    } catch (err) {
      // Pruning errors must not disable active logging — warn once and continue
      this.warnOnce('Log pruning error', err);
    }
  }

  private listOwnArchives(): ArchiveEntry[] {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(this.dir, { withFileTypes: true });
    } catch (err) {
      if (isErrno(err, 'ENOENT')) return [];
      throw err;
    }

    const archives: ArchiveEntry[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const parsed = parseArchiveFilename(entry.name, this.baseName);
      if (!parsed) continue;
      archives.push({
        fileName: entry.name,
        fullPath: path.join(this.dir, entry.name),
        date: parsed.date,
        dayNumber: parsed.dayNumber,
        seq: parsed.seq,
      });
    }

    archives.sort((a, b) => a.dayNumber - b.dayNumber || a.seq - b.seq);
    return archives;
  }

  private safeStat(targetPath: string): fs.Stats | null {
    try {
      return fs.statSync(targetPath);
    } catch (err) {
      if (isErrno(err, 'ENOENT')) return null;
      throw err;
    }
  }

  private safeUnlink(targetPath: string): void {
    try {
      fs.unlinkSync(targetPath);
    } catch (err) {
      if (!isErrno(err, 'ENOENT')) {
        throw err;
      }
    }
  }

  private warnOnce(prefix: string, err: unknown): void {
    if (this.warned) return;
    this.warned = true;
    const message = err instanceof Error ? err.message : String(err);
    try {
      this.stderr.write(`[logger] ${prefix} for "${this.filePath}": ${message}\n`);
    } catch {
      // ignore stderr write failure
    }
  }

  private failOpen(err: unknown): void {
    this.disabled = true;
    this.warnOnce('File logging disabled', err);
  }
}
