import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@partytube/database';

export interface SchemaSyncStatus {
  status: 'ok' | 'upgraded' | 'error' | 'skipped';
  addedColumns: string[];
  error?: string;
}

interface ColumnSpec {
  name: string;
  mysqlType: string;
  sqliteType: string;
}

const REQUIRED_COLUMNS: Record<'Room' | 'QueueItem' | 'GuestSession', ColumnSpec[]> = {
  Room: [
    { name: 'displaySessionId', mysqlType: 'VARCHAR(191) NULL', sqliteType: 'TEXT' },
    { name: 'displayLeaseUntil', mysqlType: 'DATETIME(3) NULL', sqliteType: 'DATETIME' },
    { name: 'fairQueue', mysqlType: 'BOOLEAN NOT NULL DEFAULT FALSE', sqliteType: 'BOOLEAN NOT NULL DEFAULT FALSE' },
    { name: 'unlimitedQueue', mysqlType: 'BOOLEAN NOT NULL DEFAULT FALSE', sqliteType: 'BOOLEAN NOT NULL DEFAULT FALSE' },
    { name: 'guestApproval', mysqlType: 'BOOLEAN NOT NULL DEFAULT FALSE', sqliteType: 'BOOLEAN NOT NULL DEFAULT FALSE' },
    { name: 'guestSeek', mysqlType: 'BOOLEAN NOT NULL DEFAULT FALSE', sqliteType: 'BOOLEAN NOT NULL DEFAULT FALSE' },
    { name: 'karaoke', mysqlType: 'BOOLEAN NOT NULL DEFAULT FALSE', sqliteType: 'BOOLEAN NOT NULL DEFAULT FALSE' },
    { name: 'hideVideo', mysqlType: 'BOOLEAN NOT NULL DEFAULT FALSE', sqliteType: 'BOOLEAN NOT NULL DEFAULT FALSE' },
    { name: 'skipIntro', mysqlType: 'BOOLEAN NOT NULL DEFAULT TRUE', sqliteType: 'BOOLEAN NOT NULL DEFAULT TRUE' },
    { name: 'endApplause', mysqlType: 'BOOLEAN NOT NULL DEFAULT TRUE', sqliteType: 'BOOLEAN NOT NULL DEFAULT TRUE' },
    { name: 'skipMode', mysqlType: "VARCHAR(191) NOT NULL DEFAULT 'off'", sqliteType: "TEXT NOT NULL DEFAULT 'off'" },
    { name: 'skipThreshold', mysqlType: 'INTEGER NOT NULL DEFAULT 2', sqliteType: 'INTEGER NOT NULL DEFAULT 2' },
  ],
  QueueItem: [
    { name: 'requesterId', mysqlType: 'VARCHAR(191) NULL', sqliteType: 'TEXT' },
    { name: 'singer', mysqlType: 'VARCHAR(191) NULL', sqliteType: 'TEXT' },
    { name: 'playbackPosition', mysqlType: 'DOUBLE NULL', sqliteType: 'REAL' },
    { name: 'playbackPaused', mysqlType: 'BOOLEAN NULL', sqliteType: 'BOOLEAN' },
  ],
  GuestSession: [
    { name: 'ipHash', mysqlType: "VARCHAR(191) NOT NULL DEFAULT ''", sqliteType: "TEXT NOT NULL DEFAULT ''" },
  ],
};

const MYSQL_CREATE_TABLES: Record<'Room' | 'QueueItem' | 'GuestSession', string> = {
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
    \`unlimitedQueue\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`guestApproval\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`guestSeek\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`karaoke\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`hideVideo\` BOOLEAN NOT NULL DEFAULT FALSE,
    \`skipIntro\` BOOLEAN NOT NULL DEFAULT TRUE,
    \`endApplause\` BOOLEAN NOT NULL DEFAULT TRUE,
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
    \`requesterId\` VARCHAR(191) NULL,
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

function isDuplicateColumnError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  return (
    code === '1060' ||
    /duplicate column/i.test(msg) ||
    /1060/.test(msg)
  );
}

function isDuplicateConstraintError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return /1061|1826|1005|121|duplicate/i.test(msg);
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private schemaStatus: SchemaSyncStatus = { status: 'skipped', addedColumns: [] };

  async onModuleInit() {
    await this.$connect();
    if (process.env.NODE_ENV !== 'test' && !process.env.JEST_WORKER_ID) {
      await this.ensureSchema();
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  getSchemaStatus(): SchemaSyncStatus {
    return {
      status: this.schemaStatus.status,
      addedColumns: [...this.schemaStatus.addedColumns],
      ...(this.schemaStatus.error ? { error: this.schemaStatus.error } : {}),
    };
  }

  async ensureSchema(databaseUrl?: string): Promise<void> {
    if (process.env.SKIP_SCHEMA_SYNC === 'true') {
      this.schemaStatus = { status: 'skipped', addedColumns: [] };
      return;
    }

    const url = (databaseUrl ?? process.env.DATABASE_URL ?? '').trim();
    const addedColumns: string[] = [];

    try {
      if (/^(mysql|mariadb):\/\//i.test(url)) {
        await this.ensureMysqlSchema(addedColumns);
      } else if (/^(file|sqlite):/i.test(url)) {
        await this.ensureSqliteSchema(addedColumns);
      } else {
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
      } else {
        this.logger.log('[DB] Schema verified');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.schemaStatus = { status: 'error', addedColumns, error: message };
      this.logger.error('[DB] Automatic schema synchronization failed', error);
    }
  }

  private async ensureMysqlSchema(addedColumns: string[]): Promise<void> {
    const tableRows = await this.$queryRawUnsafe<
      Array<{ tableName?: string; TABLE_NAME?: string }>
    >(
      `SELECT TABLE_NAME AS tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()`,
    );

    const tableMap = new Map<string, string>();
    for (const row of tableRows) {
      const rawName = row.tableName ?? row.TABLE_NAME;
      if (rawName && SAFE_IDENTIFIER_RE.test(rawName)) {
        tableMap.set(rawName.toLowerCase(), rawName);
      }
    }

    const logicalTables: Array<'Room' | 'QueueItem' | 'GuestSession'> = [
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
          await this.tryExecuteMysql(
            `ALTER TABLE \`${table}\` ADD CONSTRAINT \`QueueItem_roomId_fkey\` FOREIGN KEY (\`roomId\`) REFERENCES \`${roomTable}\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE`,
          );
        } else if (table === 'GuestSession') {
          const roomTable = tableMap.get('room') ?? 'Room';
          await this.tryExecuteMysql(
            `ALTER TABLE \`${table}\` ADD CONSTRAINT \`GuestSession_roomId_fkey\` FOREIGN KEY (\`roomId\`) REFERENCES \`${roomTable}\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE`,
          );
        }
      }
    }

    const columnRows = await this.$queryRawUnsafe<
      Array<{
        tableName?: string;
        TABLE_NAME?: string;
        columnName?: string;
        COLUMN_NAME?: string;
      }>
    >(
      `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) IN ('room', 'queueitem', 'guestsession')`,
    );

    const existingColumns = new Set<string>();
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
        if (existingColumns.has(key)) continue;

        try {
          await this.$executeRawUnsafe(
            `ALTER TABLE \`${actualTable}\` ADD COLUMN \`${col.name}\` ${col.mysqlType}`,
          );
          addedColumns.push(`${actualTable}.${col.name}`);
          this.logger.log(`[DB] Added missing column ${actualTable}.${col.name}`);
        } catch (error) {
          if (!isDuplicateColumnError(error)) {
            throw error;
          }
        }
      }
    }
  }

  private async ensureSqliteSchema(addedColumns: string[]): Promise<void> {
    const logicalTables: Array<'Room' | 'QueueItem' | 'GuestSession'> = [
      'Room',
      'QueueItem',
      'GuestSession',
    ];

    for (const table of logicalTables) {
      const rows = await this.$queryRawUnsafe<Array<{ name?: string }>>(
        `PRAGMA table_info("${table}")`,
      );
      if (!Array.isArray(rows) || rows.length === 0) {
        continue;
      }

      const existing = new Set(
        rows
          .map((row) => row.name?.toLowerCase())
          .filter((name): name is string => Boolean(name)),
      );

      for (const col of REQUIRED_COLUMNS[table]) {
        if (existing.has(col.name.toLowerCase())) continue;

        try {
          await this.$executeRawUnsafe(
            `ALTER TABLE "${table}" ADD COLUMN "${col.name}" ${col.sqliteType}`,
          );
          addedColumns.push(`${table}.${col.name}`);
          this.logger.log(`[DB] Added missing column ${table}.${col.name}`);
        } catch (error) {
          if (!isDuplicateColumnError(error)) {
            throw error;
          }
        }
      }
    }
  }

  private async tryExecuteMysql(sql: string): Promise<void> {
    try {
      await this.$executeRawUnsafe(sql);
    } catch (error) {
      if (!isDuplicateConstraintError(error)) {
        this.logger.warn(`[DB] Non-fatal constraint warning: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}
