"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppLogger = exports.DEFAULT_LOG_MAX_FILES = exports.DEFAULT_LOG_MAX_SIZE_MB = exports.DEFAULT_LOG_RETENTION_DAYS = exports.DEFAULT_LOG_FILE_NAME = void 0;
const common_1 = require("@nestjs/common");
const node_path_1 = require("node:path");
const rotating_file_writer_1 = require("./rotating-file-writer");
exports.DEFAULT_LOG_FILE_NAME = 'party-tube.log';
exports.DEFAULT_LOG_RETENTION_DAYS = 7;
exports.DEFAULT_LOG_MAX_SIZE_MB = 10;
exports.DEFAULT_LOG_MAX_FILES = 20;
const DISABLE_VALUES = new Set(['false', '0', 'off', 'none']);
const LEVEL_PRIORITY = {
    fatal: 0,
    error: 1,
    warn: 2,
    log: 3,
    debug: 4,
    verbose: 5,
};
function parsePositiveInt(raw, fallback) {
    if (!raw)
        return fallback;
    const parsed = Number.parseInt(raw.trim(), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
function parsePositiveNumber(raw, fallback) {
    if (!raw)
        return fallback;
    const parsed = Number(raw.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
function parseLogLevel(raw) {
    const normalized = raw?.trim().toLowerCase();
    if (normalized === 'fatal' ||
        normalized === 'error' ||
        normalized === 'warn' ||
        normalized === 'log' ||
        normalized === 'debug' ||
        normalized === 'verbose') {
        return normalized;
    }
    return 'log';
}
function isDisabledFlag(raw) {
    return raw !== undefined && DISABLE_VALUES.has(raw.trim().toLowerCase());
}
class AppLogger {
    constructor(options = {}) {
        this.consoleLogger = new common_1.ConsoleLogger();
        const defaultDir = (0, node_path_1.resolve)(__dirname, '../../logs');
        const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.JEST_WORKER_ID);
        this.now = options.now ?? Date.now;
        this.retentionDays =
            options.retentionDays ??
                parsePositiveInt(process.env.LOG_RETENTION_DAYS, exports.DEFAULT_LOG_RETENTION_DAYS);
        const maxSizeBytes = options.maxSizeBytes ??
            Math.max(1, Math.floor(parsePositiveNumber(process.env.LOG_MAX_SIZE_MB, exports.DEFAULT_LOG_MAX_SIZE_MB) * 1024 * 1024));
        const maxFiles = options.maxFiles ?? parsePositiveInt(process.env.LOG_MAX_FILES, exports.DEFAULT_LOG_MAX_FILES);
        this.minLevelPriority =
            LEVEL_PRIORITY[options.minLevel ?? parseLogLevel(process.env.LOG_LEVEL)];
        if (options.filePath) {
            this.logPath = (0, node_path_1.resolve)(options.filePath);
        }
        else if (options.logDirectory || options.fileName) {
            const dir = (0, node_path_1.resolve)(options.logDirectory ?? defaultDir);
            const name = (0, node_path_1.basename)((options.fileName ?? exports.DEFAULT_LOG_FILE_NAME).trim() || exports.DEFAULT_LOG_FILE_NAME);
            this.logPath = (0, node_path_1.join)(dir, name);
        }
        else if (process.env.LOG_FILE?.trim() && !isDisabledFlag(process.env.LOG_FILE)) {
            this.logPath = (0, node_path_1.resolve)(process.env.LOG_FILE.trim());
        }
        else {
            const dir = process.env.LOG_DIR?.trim() ? (0, node_path_1.resolve)(process.env.LOG_DIR.trim()) : defaultDir;
            const rawName = process.env.LOG_FILE_NAME ?? exports.DEFAULT_LOG_FILE_NAME;
            const name = (0, node_path_1.basename)(rawName.trim() || exports.DEFAULT_LOG_FILE_NAME);
            this.logPath = (0, node_path_1.join)(dir, name);
        }
        if (options.logToFile !== undefined) {
            this.logToFile = options.logToFile;
        }
        else if (isDisabledFlag(process.env.LOG_TO_FILE) || isDisabledFlag(process.env.LOG_FILE)) {
            this.logToFile = false;
        }
        else {
            this.logToFile = !isTestEnv;
        }
        this.writer = this.logToFile
            ? new rotating_file_writer_1.RotatingFileWriter({
                filePath: this.logPath,
                retentionDays: this.retentionDays,
                maxSizeBytes,
                maxFiles,
                now: this.now,
                stderr: options.stderr,
            })
            : null;
    }
    getLogPath() {
        return this.logPath;
    }
    getRetentionDays() {
        return this.retentionDays;
    }
    isFileLoggingEnabled() {
        return this.logToFile && !(this.writer?.isDisabled() ?? true);
    }
    log(...args) {
        if (!this.shouldEmit('log'))
            return;
        const [message, ...optionalParams] = args;
        this.consoleLogger.log(message, ...optionalParams);
        this.write('LOG', message, optionalParams);
    }
    error(...args) {
        if (!this.shouldEmit('error'))
            return;
        const [message, ...optionalParams] = args;
        this.consoleLogger.error(message, ...optionalParams);
        this.write('ERROR', message, optionalParams);
    }
    warn(...args) {
        if (!this.shouldEmit('warn'))
            return;
        const [message, ...optionalParams] = args;
        this.consoleLogger.warn(message, ...optionalParams);
        this.write('WARN', message, optionalParams);
    }
    debug(...args) {
        if (!this.shouldEmit('debug'))
            return;
        const [message, ...optionalParams] = args;
        this.consoleLogger.debug(message, ...optionalParams);
        this.write('DEBUG', message, optionalParams);
    }
    verbose(...args) {
        if (!this.shouldEmit('verbose'))
            return;
        const [message, ...optionalParams] = args;
        this.consoleLogger.verbose(message, ...optionalParams);
        this.write('VERBOSE', message, optionalParams);
    }
    fatal(...args) {
        if (!this.shouldEmit('fatal'))
            return;
        const [message, ...optionalParams] = args;
        this.consoleLogger.fatal(message, ...optionalParams);
        this.write('FATAL', message, optionalParams);
    }
    setLogLevels(levels) {
        this.consoleLogger.setLogLevels(levels);
        if (levels.length > 0) {
            this.minLevelPriority = Math.max(...levels.map((level) => LEVEL_PRIORITY[level]));
        }
    }
    shouldEmit(level) {
        return LEVEL_PRIORITY[level] <= this.minLevelPriority;
    }
    write(level, message, optionalParams) {
        if (!this.writer)
            return;
        const values = [message, ...optionalParams]
            .filter((value) => value !== undefined)
            .map((value) => this.stringify(value));
        const line = `[${new Date(this.now()).toISOString()}] [pid:${process.pid}] [${level}] ${values.join(' ')}\n`;
        this.writer.write(line);
    }
    stringify(value) {
        if (value instanceof Error) {
            const base = value.stack || value.message;
            const errWithMeta = value;
            if (errWithMeta.code !== undefined || errWithMeta.meta !== undefined) {
                const parts = [];
                if (errWithMeta.code !== undefined)
                    parts.push(`code=${String(errWithMeta.code)}`);
                if (errWithMeta.meta !== undefined) {
                    try {
                        parts.push(`meta=${JSON.stringify(errWithMeta.meta)}`);
                    }
                    catch {
                        parts.push(`meta=${String(errWithMeta.meta)}`);
                    }
                }
                return `${base} [${parts.join(' ')}]`;
            }
            return base;
        }
        if (typeof value === 'string')
            return value;
        try {
            return JSON.stringify(value);
        }
        catch {
            return String(value);
        }
    }
}
exports.AppLogger = AppLogger;
//# sourceMappingURL=app.logger.js.map