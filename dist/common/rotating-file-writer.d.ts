export interface RotatingFileWriterOptions {
    filePath: string;
    retentionDays: number;
    maxSizeBytes: number;
    maxFiles: number;
    now?: () => number;
    stderr?: {
        write(chunk: string): unknown;
    };
}
export interface ArchiveEntry {
    fileName: string;
    fullPath: string;
    date: string;
    dayNumber: number;
    seq: number;
}
export declare function getBangkokDateString(now?: Date | number): string;
export declare function dateStringToDayNumber(dateStr: string): number;
export declare function parseArchiveFilename(fileName: string, baseName: string): {
    date: string;
    dayNumber: number;
    seq: number;
} | null;
export declare class RotatingFileWriter {
    readonly filePath: string;
    private readonly dir;
    private readonly baseName;
    private readonly retentionDays;
    private readonly maxSizeBytes;
    private readonly maxFiles;
    private readonly now;
    private readonly usesCustomClock;
    private readonly stderr;
    private activeDate;
    private disabled;
    private warned;
    constructor(options: RotatingFileWriterOptions);
    isDisabled(): boolean;
    write(chunk: string): void;
    private initialize;
    private handleDailyBoundary;
    private hasArchiveForDate;
    private rotateFile;
    pruneArchives(todayDate?: string): void;
    private listOwnArchives;
    private safeStat;
    private safeUnlink;
    private warnOnce;
    private failOpen;
}
