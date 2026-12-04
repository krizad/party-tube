"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var HealthController_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.HealthController = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../prisma/prisma.service");
let HealthController = HealthController_1 = class HealthController {
    constructor(prisma) {
        this.prisma = prisma;
        this.logger = new common_1.Logger(HealthController_1.name);
    }
    async check() {
        const start = Date.now();
        let databaseStatus = 'disconnected';
        let latencyMs;
        try {
            await this.prisma.$queryRaw `SELECT 1`;
            databaseStatus = 'connected';
            latencyMs = Date.now() - start;
        }
        catch (error) {
            this.logger.error('[HEALTH] Database connectivity check failed', error);
            databaseStatus = 'disconnected';
        }
        const schema = this.prisma.getSchemaStatus();
        const memory = process.memoryUsage();
        const isHealthy = databaseStatus === 'connected' && schema.status !== 'error';
        return {
            status: isHealthy ? 'ok' : 'degraded',
            service: 'partytube-api',
            environment: process.env.NODE_ENV || 'development',
            nodeVersion: process.version,
            pid: process.pid,
            uptimeSeconds: Math.floor(process.uptime()),
            timestamp: new Date().toISOString(),
            database: {
                status: databaseStatus,
                latencyMs,
                schema: schema.status,
            },
            memory: {
                rssMb: Math.round(memory.rss / 1024 / 1024),
                heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
                heapTotalMb: Math.round(memory.heapTotal / 1024 / 1024),
            },
        };
    }
};
exports.HealthController = HealthController;
__decorate([
    (0, common_1.Get)(),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], HealthController.prototype, "check", null);
exports.HealthController = HealthController = HealthController_1 = __decorate([
    (0, common_1.Controller)(['health', 'api/health']),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], HealthController);
//# sourceMappingURL=health.controller.js.map