import { Controller, Get, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Controller(['health', 'api/health'])
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check() {
    const start = Date.now();
    let databaseStatus: 'connected' | 'disconnected' = 'disconnected';
    let latencyMs: number | undefined;

    try {
      await this.prisma.$queryRaw`SELECT 1`;
      databaseStatus = 'connected';
      latencyMs = Date.now() - start;
    } catch (error) {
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
}
