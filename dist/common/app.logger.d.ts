import { ConsoleLogger, LoggerService, LogLevel } from '@nestjs/common';
export declare const DEFAULT_LOG_FILE_NAME = "party-tube.log";
export declare const DEFAULT_LOG_RETENTION_DAYS = 7;
export declare const DEFAULT_LOG_MAX_SIZE_MB = 10;
export declare const DEFAULT_LOG_MAX_FILES = 20;
export interface AppLoggerOptions {
    filePath?: string;
    logDirectory?: string;
    fileName?: string;
    logToFile?: boolean;
    retentionDays?: number;
    maxSizeBytes?: number;
    maxFiles?: number;
    minLevel?: LogLevel;
    now?: () => number;
    stderr?: {
        write(chunk: string): unknown;
    };
}
export declare class AppLogger implements LoggerService {
    private readonly consoleLogger;
    private readonly logPath;
    private readonly logToFile;
    private readonly retentionDays;
    private readonly writer;
    private readonly now;
    private minLevelPriority;
    constructor(options?: AppLoggerOptions);
    getLogPath(): string;
    getRetentionDays(): number;
    isFileLoggingEnabled(): boolean;
    log(...args: Parameters<LoggerService['log']>): void;
    error(...args: Parameters<LoggerService['error']>): void;
    warn(...args: Parameters<LoggerService['warn']>): void;
    debug(...args: Parameters<LoggerService['debug']>): void;
    verbose(...args: Parameters<LoggerService['verbose']>): void;
    fatal(...args: Parameters<LoggerService['fatal']>): void;
    setLogLevels(levels: Parameters<ConsoleLogger['setLogLevels']>[0]): void;
    private shouldEmit;
    private write;
    private stringify;
}
