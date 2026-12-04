"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var PrismaService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.PrismaService = void 0;
const common_1 = require("@nestjs/common");
const database_1 = require("@partytube/database");
const REQUIRED_COLUMNS = {
    Room: [
        { name: 'displaySessionId', mysqlType: 'VARCHAR(191) NULL', sqliteType: 'TEXT' },
        { name: 'displayLeaseUntil', mysqlType: 'DATETIME(3) NULL', sqliteType: 'DATETIME' },
        { name: 'fairQueue', mysqlType: 'BOOLEAN NOT NULL DEFAULT FALSE', sqliteType: 'BOOLEAN NOT NULL DEFAULT FALSE' },
        { name: 'guestApproval', mysqlType: 'BOOLEAN NOT NULL DEFAULT FALSE', sqliteType: 'BOOLEAN NOT NULL DEFAULT FALSE' },
        { name: 'guestSeek', mysqlType: 'BOOLEAN NOT NULL DEFAULT TRUE', sqliteType: 'BOOLEAN NOT NULL DEFAULT TRUE' },
        { name: 'karaoke', mysqlType: 'BOOLEAN NOT NULL DEFAULT FALSE', sqliteType: 'BOOLEAN NOT NULL DEFAULT FALSE' },
        { name: 'skipMode', mysqlType: "VARCHAR(191) NOT NULL DEFAULT 'off'", sqliteType: "TEXT NOT NULL DEFAULT 'off'" },
        { name: 'skipThreshold', mysqlType: 'INTEGER NOT NULL DEFAULT 2', sqliteType: 'INTEGER NOT NULL DEFAULT 2' },
    ],
    QueueItem: [
        { name: 'singer', mysqlType: 'VARCHAR(191) NULL', sqliteType: 'TEXT' },
        { name: 'playbackPosition', mysqlType: 'DOUBLE NULL', sqliteType: 'REAL' },
        { name: 'playbackPaused', mysqlType: 'BOOLEAN NULL', sqliteType: 'BOOLEAN' },
    ],
    GuestSession: [
        { name: 'ipHash', mysqlType: "VARCHAR(191) NOT NULL DEFAULT ''", sqliteType: "TEXT NOT NULL DEFAULT ''" },
    ],
};
const MYSQL_CREATE_TABLES = {
    Room: `CREATE TABLE IF NOT EXISTS \`Room\` (
    \`id\` VARCHAR(191) NOT NULL,
    \`code\` VARCHAR(191) NOT NULL,
    \`hostToken\` VARCHAR(191) NOT NULL,
    \`title\` VARCHAR(191) NULL,
    \`status\` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
    \`currentQueueItemId\` VARCHAR(191) NULL,
    \`displaySessionId\` VARCHAR(191) NULL,
    \`displayLeaseUntil\` DATETIME(3) NULL,
    \`fairQueue\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`guestApproval\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`guestSeek\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`karaoke\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`skipMode\` VARCHAR(191) NOT NULL DEFAULT 'off',
    \`skipThreshold\` INTEGER NOT NULL DEFAULT 2,
    \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    UNIQUE INDEX \`Room_code_key\`(\`code\`),
    PRIMARY KEY (\`id\`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    QueueItem: `CREATE TABLE IF NOT EXISTS \`QueueItem\` (
    \`id\` VARCHAR(191) NOT NULL,
    \`roomId\` VARCHAR(191) NOT NULL,
    \`videoId\` VARCHAR(191) NOT NULL,
    \`title\` VARCHAR(191) NOT NULL,
    \`thumbnailUrl\` VARCHAR(191) NOT NULL,
    \`channelTitle\` VARCHAR(191) NOT NULL,
    \`durationSeconds\` INTEGER NOT NULL,
    \`addedBy\` VARCHAR(191) NOT NULL,
    \`singer\` VARCHAR(191) NULL,
    \`status\` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    \`orderIndex\` INTEGER NOT NULL,
    \`playedAt\` DATETIME(3) NULL,
    \`playbackPosition\` DOUBLE NULL,
    \`playbackPaused\` BOOLEAN NULL,
    \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX \`QueueItem_roomId_status_idx\`(\`roomId\`, \`status\`),
    INDEX \`QueueItem_roomId_orderIndex_idx\`(\`roomId\`, \`orderIndex\`),
    PRIMARY KEY (\`id\`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    GuestSession: `CREATE TABLE IF NOT EXISTS \`GuestSession\` (
    \`id\` VARCHAR(191) NOT NULL,
    \`roomId\` VARCHAR(191) NOT NULL,
    \`socketId\` VARCHAR(191) NOT NULL,
    \`nickname\` VARCHAR(191) NOT NULL,
    \`ipHash\` VARCHAR(191) NOT NULL DEFAULT '',
    \`joinedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    \`lastActiveAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    INDEX \`GuestSession_roomId_idx\`(\`roomId\`),
    PRIMARY KEY (\`id\`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
};
const SAFE_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
function isDuplicateColumnError(error) {
    const msg = error instanceof Error ? error.message : String(error);
    const code = typeof error === 'object' && error !== null && 'code' in error
        ? String(error.code)
        : '';
    return (code === '1060' ||
        /duplicate column/i.test(msg) ||
        /1060/.test(msg));
}
function isDuplicateConstraintError(error) {
    const msg = error instanceof Error ? error.message : String(error);
    return /1061|1826|1005|121|duplicate/i.test(msg);
}
let PrismaService = PrismaService_1 = class PrismaService extends database_1.PrismaClient {
    constructor() {
        super(...arguments);
        this.logger = new common_1.Logger(PrismaService_1.name);
        this.schemaStatus = { status: 'skipped', addedColumns: [] };
    }
    async onModuleInit() {
        await this.$connect();
        if (process.env.NODE_ENV !== 'test' && !process.env.JEST_WORKER_ID) {
            await this.ensureSchema();
        }
    }
    async onModuleDestroy() {
        await this.$disconnect();
    }
    getSchemaStatus() {
        return {
            status: this.schemaStatus.status,
            addedColumns: [...this.schemaStatus.addedColumns],
            ...(this.schemaStatus.error ? { error: this.schemaStatus.error } : {}),
        };
    }
    async ensureSchema(databaseUrl) {
        if (process.env.SKIP_SCHEMA_SYNC === 'true') {
            this.schemaStatus = { status: 'skipped', addedColumns: [] };
            return;
        }
        const url = (databaseUrl ?? process.env.DATABASE_URL ?? '').trim();
        const addedColumns = [];
        try {
            if (/^(mysql|mariadb):\/\//i.test(url)) {
                await this.ensureMysqlSchema(addedColumns);
            }
            else if (/^(file|sqlite):/i.test(url)) {
                await this.ensureSqliteSchema(addedColumns);
            }
            else {
                this.logger.warn('[DB] Skipping automatic schema check: unsupported or empty DATABASE_URL');
                this.schemaStatus = { status: 'skipped', addedColumns: [] };
                return;
            }
            this.schemaStatus = {
                status: addedColumns.length > 0 ? 'upgraded' : 'ok',
                addedColumns,
            };
            if (addedColumns.length > 0) {
                this.logger.log(`[DB] Schema upgraded: added ${addedColumns.join(', ')}`);
            }
            else {
                this.logger.log('[DB] Schema verified');
            }
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.schemaStatus = { status: 'error', addedColumns, error: message };
            this.logger.error('[DB] Automatic schema synchronization failed', error);
        }
    }
    async ensureMysqlSchema(addedColumns) {
        const tableRows = await this.$queryRawUnsafe(`SELECT TABLE_NAME AS tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()`);
        const tableMap = new Map();
        for (const row of tableRows) {
            const rawName = row.tableName ?? row.TABLE_NAME;
            if (rawName && SAFE_IDENTIFIER_RE.test(rawName)) {
                tableMap.set(rawName.toLowerCase(), rawName);
            }
        }
        const logicalTables = [
            'Room',
            'QueueItem',
            'GuestSession',
        ];
        for (const table of logicalTables) {
            if (!tableMap.has(table.toLowerCase())) {
                await this.$executeRawUnsafe(MYSQL_CREATE_TABLES[table]);
                tableMap.set(table.toLowerCase(), table);
                this.logger.log(`[DB] Created missing table ${table}`);
                if (table === 'QueueItem') {
                    const roomTable = tableMap.get('room') ?? 'Room';
                    await this.tryExecuteMysql(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`QueueItem_roomId_fkey\` FOREIGN KEY (\`roomId\`) REFERENCES \`${roomTable}\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE`);
                }
                else if (table === 'GuestSession') {
                    const roomTable = tableMap.get('room') ?? 'Room';
                    await this.tryExecuteMysql(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`GuestSession_roomId_fkey\` FOREIGN KEY (\`roomId\`) REFERENCES \`${roomTable}\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE`);
                }
            }
        }
        const columnRows = await this.$queryRawUnsafe(`SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) IN ('room', 'queueitem', 'guestsession')`);
        const existingColumns = new Set();
        for (const row of columnRows) {
            const t = row.tableName ?? row.TABLE_NAME;
            const c = row.columnName ?? row.COLUMN_NAME;
            if (t && c) {
                existingColumns.add(`${t.toLowerCase()}.${c.toLowerCase()}`);
            }
        }
        for (const logicalTable of logicalTables) {
            const actualTable = tableMap.get(logicalTable.toLowerCase()) ?? logicalTable;
            for (const col of REQUIRED_COLUMNS[logicalTable]) {
                const key = `${actualTable.toLowerCase()}.${col.name.toLowerCase()}`;
                if (existingColumns.has(key))
                    continue;
                try {
                    await this.$executeRawUnsafe(`ALTER TABLE \`${actualTable}\` ADD COLUMN \`${col.name}\` ${col.mysqlType}`);
                    addedColumns.push(`${actualTable}.${col.name}`);
                    this.logger.log(`[DB] Added missing column ${actualTable}.${col.name}`);
                }
                catch (error) {
                    if (!isDuplicateColumnError(error)) {
                        throw error;
                    }
                }
            }
        }
    }
    async ensureSqliteSchema(addedColumns) {
        const logicalTables = [
            'Room',
            'QueueItem',
            'GuestSession',
        ];
        for (const table of logicalTables) {
            const rows = await this.$queryRawUnsafe(`PRAGMA table_info("${table}")`);
            if (!Array.isArray(rows) || rows.length === 0) {
                continue;
            }
            const existing = new Set(rows
                .map((row) => row.name?.toLowerCase())
                .filter((name) => Boolean(name)));
            for (const col of REQUIRED_COLUMNS[table]) {
                if (existing.has(col.name.toLowerCase()))
                    continue;
                try {
                    await this.$executeRawUnsafe(`ALTER TABLE "${table}" ADD COLUMN "${col.name}" ${col.sqliteType}`);
                    addedColumns.push(`${table}.${col.name}`);
                    this.logger.log(`[DB] Added missing column ${table}.${col.name}`);
                }
                catch (error) {
                    if (!isDuplicateColumnError(error)) {
                        throw error;
                    }
                }
            }
        }
    }
    async tryExecuteMysql(sql) {
        try {
            await this.$executeRawUnsafe(sql);
        }
        catch (error) {
            if (!isDuplicateConstraintError(error)) {
                this.logger.warn(`[DB] Non-fatal constraint warning: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
    }
};
exports.PrismaService = PrismaService;
exports.PrismaService = PrismaService = PrismaService_1 = __decorate([
    (0, common_1.Injectable)()
], PrismaService);
//# sourceMappingURL=prisma.service.js.map