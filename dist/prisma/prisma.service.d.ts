import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@partytube/database';
export interface SchemaSyncStatus {
    status: 'ok' | 'upgraded' | 'error' | 'skipped';
    addedColumns: string[];
    error?: string;
}
export declare class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
    private readonly logger;
    private schemaStatus;
    onModuleInit(): Promise<void>;
    onModuleDestroy(): Promise<void>;
    getSchemaStatus(): SchemaSyncStatus;
    ensureSchema(databaseUrl?: string): Promise<void>;
    private ensureMysqlSchema;
    private ensureSqliteSchema;
    private tryExecuteMysql;
}
