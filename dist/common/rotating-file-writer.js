"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RotatingFileWriter = void 0;
exports.getBangkokDateString = getBangkokDateString;
exports.dateStringToDayNumber = dateStringToDayNumber;
exports.parseArchiveFilename = parseArchiveFilename;
const fs = require("node:fs");
const path = require("node:path");
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
function getBangkokDateString(now = Date.now()) {
    const ms = typeof now === 'number' ? now : now.getTime();
    const bkk = new Date(ms + BANGKOK_OFFSET_MS);
    const year = bkk.getUTCFullYear();
    const month = String(bkk.getUTCMonth() + 1).padStart(2, '0');
    const day = String(bkk.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}
function dateStringToDayNumber(dateStr) {
    const year = Number(dateStr.slice(0, 4));
    const month = Number(dateStr.slice(5, 7));
    const day = Number(dateStr.slice(8, 10));
    return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}
function parseArchiveFilename(fileName, baseName) {
    const prefix = `${baseName}.`;
    if (!fileName.startsWith(prefix))
        return null;
    const suffix = fileName.slice(prefix.length);
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:\.([1-9]\d*))?$/.exec(suffix);
    if (!match)
        return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31)
        return null;
    const utcCheck = new Date(Date.UTC(year, month - 1, day));
    if (utcCheck.getUTCFullYear() !== year ||
        utcCheck.getUTCMonth() !== month - 1 ||
        utcCheck.getUTCDate() !== day) {
        return null;
    }
    return {
        date: `${match[1]}-${match[2]}-${match[3]}`,
        dayNumber: Math.floor(utcCheck.getTime() / DAY_MS),
        seq: match[4] ? Number(match[4]) : 0,
    };
}
function isErrno(err, code) {
    return (typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        err.code === code);
}
class RotatingFileWriter {
    constructor(options) {
        this.disabled = false;
        this.warned = false;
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
    isDisabled() {
        return this.disabled;
    }
    write(chunk) {
        if (this.disabled)
            return;
        try {
            const today = getBangkokDateString(this.now());
            const chunkBytes = Buffer.byteLength(chunk, 'utf8');
            if (today !== this.activeDate) {
                this.handleDailyBoundary(today);
            }
            const stat = this.safeStat(this.filePath);
            if (stat && stat.size > 0 && stat.size + chunkBytes > this.maxSizeBytes) {
                this.rotateFile(today, 'size');
            }
            try {
                fs.appendFileSync(this.filePath, chunk, 'utf8');
            }
            catch (err) {
                if (isErrno(err, 'ENOENT')) {
                    fs.mkdirSync(this.dir, { recursive: true });
                    fs.appendFileSync(this.filePath, chunk, 'utf8');
                }
                else {
                    throw err;
                }
            }
            this.activeDate = today;
        }
        catch (err) {
            this.failOpen(err);
        }
    }
    initialize() {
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
        }
        catch (err) {
            this.failOpen(err);
        }
    }
    handleDailyBoundary(today) {
        const stat = this.safeStat(this.filePath);
        if (!stat || stat.size === 0) {
            this.activeDate = today;
            return;
        }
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
    hasArchiveForDate(date) {
        return this.listOwnArchives().some((entry) => entry.date === date);
    }
    rotateFile(archiveDate, reason) {
        const srcStat = this.safeStat(this.filePath);
        if (!srcStat || srcStat.size === 0)
            return;
        const sameDateArchives = this.listOwnArchives().filter((a) => a.date === archiveDate);
        const maxSeqForDate = sameDateArchives.reduce((max, a) => Math.max(max, a.seq), 0);
        const hasBaseArchive = sameDateArchives.some((a) => a.seq === 0);
        const startSeq = reason === 'daily' && !hasBaseArchive && sameDateArchives.length === 0
            ? 0
            : maxSeqForDate + 1;
        for (let attempt = 0; attempt < 1000; attempt++) {
            const seq = startSeq + attempt;
            const targetPath = seq === 0 ? `${this.filePath}.${archiveDate}` : `${this.filePath}.${archiveDate}.${seq}`;
            try {
                fs.linkSync(this.filePath, targetPath);
                try {
                    fs.unlinkSync(this.filePath);
                }
                catch (unlinkErr) {
                    if (!isErrno(unlinkErr, 'ENOENT')) {
                        throw unlinkErr;
                    }
                }
                this.pruneArchives(getBangkokDateString(this.now()));
                return;
            }
            catch (err) {
                if (isErrno(err, 'ENOENT')) {
                    return;
                }
                if (isErrno(err, 'EEXIST')) {
                    const dstStat = this.safeStat(targetPath);
                    if (dstStat &&
                        srcStat.ino > 0 &&
                        dstStat.ino === srcStat.ino &&
                        dstStat.dev === srcStat.dev) {
                        return;
                    }
                    continue;
                }
                if (isErrno(err, 'EXDEV') ||
                    isErrno(err, 'EPERM') ||
                    isErrno(err, 'ENOTSUP') ||
                    isErrno(err, 'ENOSYS')) {
                    if (!fs.existsSync(targetPath)) {
                        try {
                            fs.renameSync(this.filePath, targetPath);
                            this.pruneArchives(getBangkokDateString(this.now()));
                        }
                        catch (renameErr) {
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
    pruneArchives(todayDate = getBangkokDateString(this.now())) {
        try {
            const todayDayNumber = dateStringToDayNumber(todayDate);
            const archives = this.listOwnArchives();
            const remaining = [];
            for (const archive of archives) {
                const ageDays = todayDayNumber - archive.dayNumber;
                if (ageDays >= this.retentionDays) {
                    this.safeUnlink(archive.fullPath);
                }
                else {
                    remaining.push(archive);
                }
            }
            if (remaining.length > this.maxFiles) {
                const excessCount = remaining.length - this.maxFiles;
                for (let i = 0; i < excessCount; i++) {
                    this.safeUnlink(remaining[i].fullPath);
                }
            }
        }
        catch (err) {
            this.warnOnce('Log pruning error', err);
        }
    }
    listOwnArchives() {
        let entries;
        try {
            entries = fs.readdirSync(this.dir, { withFileTypes: true });
        }
        catch (err) {
            if (isErrno(err, 'ENOENT'))
                return [];
            throw err;
        }
        const archives = [];
        for (const entry of entries) {
            if (!entry.isFile())
                continue;
            const parsed = parseArchiveFilename(entry.name, this.baseName);
            if (!parsed)
                continue;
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
    safeStat(targetPath) {
        try {
            return fs.statSync(targetPath);
        }
        catch (err) {
            if (isErrno(err, 'ENOENT'))
                return null;
            throw err;
        }
    }
    safeUnlink(targetPath) {
        try {
            fs.unlinkSync(targetPath);
        }
        catch (err) {
            if (!isErrno(err, 'ENOENT')) {
                throw err;
            }
        }
    }
    warnOnce(prefix, err) {
        if (this.warned)
            return;
        this.warned = true;
        const message = err instanceof Error ? err.message : String(err);
        try {
            this.stderr.write(`[logger] ${prefix} for "${this.filePath}": ${message}\n`);
        }
        catch {
        }
    }
    failOpen(err) {
        this.disabled = true;
        this.warnOnce('File logging disabled', err);
    }
}
exports.RotatingFileWriter = RotatingFileWriter;
//# sourceMappingURL=rotating-file-writer.js.map