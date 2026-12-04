import { ConsoleLogger, LoggerService, LogLevel } from '@nestjs/common';
import { basename, join, resolve } from 'node:path';
import { RotatingFileWriter } from './rotating-file-writer';

export const DEFAULT_LOG_FILE_NAME = 'party-tube.log';
export const DEFAULT_LOG_RETENTION_DAYS = 7;
export const DEFAULT_LOG_MAX_SIZE_MB = 10;
export const DEFAULT_LOG_MAX_FILES = 20;

const DISABLE_VALUES = new Set(['false', '0', 'off', 'none']);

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
  stderr?: { write(chunk: string): unknown };
}

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  fatal: 0,
  error: 1,
  warn: 2,
  log: 3,
  debug: 4,
  verbose: 5,
};

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseLogLevel(raw: string | undefined): LogLevel {
  const normalized = raw?.trim().toLowerCase();
  if (
    normalized === 'fatal' ||
    normalized === 'error' ||
    normalized === 'warn' ||
    normalized === 'log' ||
    normalized === 'debug' ||
    normalized === 'verbose'
  ) {
    return normalized;
  }
  return 'log';
}

function isDisabledFlag(raw: string | undefined): boolean {
  return raw !== undefined && DISABLE_VALUES.has(raw.trim().toLowerCase());
}

/**
 * Dual console + unbuffered rotating file logger for Plesk Shared Hosting.
 * Writes to `logs/party-tube.log` by default with daily rollover (Asia/Bangkok)
 * and 7-day retention.
 */
export class AppLogger implements LoggerService {
  private readonly consoleLogger = new ConsoleLogger();
  private readonly logPath: string;
  private readonly logToFile: boolean;
  private readonly retentionDays: number;
  private readonly writer: RotatingFileWriter | null;
  private readonly now: () => number;
  private minLevelPriority: number;

  constructor(options: AppLoggerOptions = {}) {
    const defaultDir = resolve(__dirname, '../../logs');
    const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.JEST_WORKER_ID);

    this.now = options.now ?? Date.now;
    this.retentionDays =
      options.retentionDays ??
      parsePositiveInt(process.env.LOG_RETENTION_DAYS, DEFAULT_LOG_RETENTION_DAYS);

    const maxSizeBytes =
      options.maxSizeBytes ??
      Math.max(
        1,
        Math.floor(
          parsePositiveNumber(process.env.LOG_MAX_SIZE_MB, DEFAULT_LOG_MAX_SIZE_MB) * 1024 * 1024,
        ),
      );
    const maxFiles =
      options.maxFiles ?? parsePositiveInt(process.env.LOG_MAX_FILES, DEFAULT_LOG_MAX_FILES);

    this.minLevelPriority =
      LEVEL_PRIORITY[options.minLevel ?? parseLogLevel(process.env.LOG_LEVEL)];

    if (options.filePath) {
      this.logPath = resolve(options.filePath);
    } else if (options.logDirectory || options.fileName) {
      const dir = resolve(options.logDirectory ?? defaultDir);
      const name = basename((options.fileName ?? DEFAULT_LOG_FILE_NAME).trim() || DEFAULT_LOG_FILE_NAME);
      this.logPath = join(dir, name);
    } else if (process.env.LOG_FILE?.trim() && !isDisabledFlag(process.env.LOG_FILE)) {
      this.logPath = resolve(process.env.LOG_FILE.trim());
    } else {
      const dir = process.env.LOG_DIR?.trim() ? resolve(process.env.LOG_DIR.trim()) : defaultDir;
      const rawName = process.env.LOG_FILE_NAME ?? DEFAULT_LOG_FILE_NAME;
      const name = basename(rawName.trim() || DEFAULT_LOG_FILE_NAME);
      this.logPath = join(dir, name);
    }

    if (options.logToFile !== undefined) {
      this.logToFile = options.logToFile;
    } else if (isDisabledFlag(process.env.LOG_TO_FILE) || isDisabledFlag(process.env.LOG_FILE)) {
      this.logToFile = false;
    } else {
      this.logToFile = !isTestEnv;
    }

    this.writer = this.logToFile
      ? new RotatingFileWriter({
          filePath: this.logPath,
          retentionDays: this.retentionDays,
          maxSizeBytes,
          maxFiles,
          now: this.now,
          stderr: options.stderr,
        })
      : null;
  }

  getLogPath(): string {
    return this.logPath;
  }

  getRetentionDays(): number {
    return this.retentionDays;
  }

  isFileLoggingEnabled(): boolean {
    return this.logToFile && !(this.writer?.isDisabled() ?? true);
  }

  log(...args: Parameters<LoggerService['log']>): void {
    if (!this.shouldEmit('log')) return;
    const [message, ...optionalParams] = args;
    this.consoleLogger.log(message, ...optionalParams);
    this.write('LOG', message, optionalParams);
  }

  error(...args: Parameters<LoggerService['error']>): void {
    if (!this.shouldEmit('error')) return;
    const [message, ...optionalParams] = args;
    this.consoleLogger.error(message, ...optionalParams);
    this.write('ERROR', message, optionalParams);
  }

  warn(...args: Parameters<LoggerService['warn']>): void {
    if (!this.shouldEmit('warn')) return;
    const [message, ...optionalParams] = args;
    this.consoleLogger.warn(message, ...optionalParams);
    this.write('WARN', message, optionalParams);
  }

  debug(...args: Parameters<LoggerService['debug']>): void {
    if (!this.shouldEmit('debug')) return;
    const [message, ...optionalParams] = args;
    this.consoleLogger.debug(message, ...optionalParams);
    this.write('DEBUG', message, optionalParams);
  }

  verbose(...args: Parameters<LoggerService['verbose']>): void {
    if (!this.shouldEmit('verbose')) return;
    const [message, ...optionalParams] = args;
    this.consoleLogger.verbose(message, ...optionalParams);
    this.write('VERBOSE', message, optionalParams);
  }

  fatal(...args: Parameters<LoggerService['fatal']>): void {
    if (!this.shouldEmit('fatal')) return;
    const [message, ...optionalParams] = args;
    this.consoleLogger.fatal(message, ...optionalParams);
    this.write('FATAL', message, optionalParams);
  }

  setLogLevels(levels: Parameters<ConsoleLogger['setLogLevels']>[0]): void {
    this.consoleLogger.setLogLevels(levels);
    if (levels.length > 0) {
      this.minLevelPriority = Math.max(...levels.map((level) => LEVEL_PRIORITY[level]));
    }
  }

  private shouldEmit(level: LogLevel): boolean {
    return LEVEL_PRIORITY[level] <= this.minLevelPriority;
  }

  private write(level: string, message: unknown, optionalParams: unknown[]): void {
    if (!this.writer) return;

    const values = [message, ...optionalParams]
      .filter((value) => value !== undefined)
      .map((value) => this.stringify(value));
    const line = `[${new Date(this.now()).toISOString()}] [pid:${process.pid}] [${level}] ${values.join(' ')}\n`;

    this.writer.write(line);
  }

  private stringify(value: unknown): string {
    if (value instanceof Error) {
      const base = value.stack || value.message;
      const errWithMeta = value as Error & {
        code?: unknown;
        meta?: unknown;
        clientVersion?: unknown;
      };
      if (errWithMeta.code !== undefined || errWithMeta.meta !== undefined) {
        const parts: string[] = [];
        if (errWithMeta.code !== undefined) parts.push(`code=${String(errWithMeta.code)}`);
        if (errWithMeta.meta !== undefined) {
          try {
            parts.push(`meta=${JSON.stringify(errWithMeta.meta)}`);
          } catch {
            parts.push(`meta=${String(errWithMeta.meta)}`);
          }
        }
        return `${base} [${parts.join(' ')}]`;
      }
      return base;
    }
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
}
