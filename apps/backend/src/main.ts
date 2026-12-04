import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { AppLogger } from './common/app.logger';
import { AllExceptionsFilter } from './common/http-exception.filter';

interface MinimalRequest {
  method?: string;
  originalUrl?: string;
  url?: string;
}

interface MinimalResponse {
  statusCode: number;
  on(event: 'finish', listener: () => void): void;
}

function registerProcessLogging(logger: AppLogger): void {
  process.on('uncaughtException', (error: Error) => {
    logger.fatal('[SYS] Uncaught exception', error);
  });

  process.on('unhandledRejection', (reason: unknown) => {
    logger.error(
      '[SYS] Unhandled promise rejection',
      reason instanceof Error ? reason : String(reason),
    );
  });
}

async function bootstrap() {
  const appLogger = new AppLogger();
  registerProcessLogging(appLogger);

  const app = await NestFactory.create(AppModule, {
    logger: appLogger,
  });

  app.enableCors({
    origin: '*',
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  const httpAdapterHost = app.get(HttpAdapterHost);
  app.useGlobalFilters(new AllExceptionsFilter(httpAdapterHost));

  app.use((req: MinimalRequest, res: MinimalResponse, next: () => void) => {
    const start = Date.now();
    res.on('finish', () => {
      const durationMs = Date.now() - start;
      const method = req.method || 'UNKNOWN';
      const url = req.originalUrl || req.url || '';
      const status = res.statusCode;
      const line = `[HTTP] ${method} ${url} ${status} ${durationMs}ms`;

      if ((url === '/health' || url === '/api/health') && status < 400) {
        appLogger.debug(line, 'HttpRequest');
      } else if (status >= 500) {
        appLogger.error(line, 'HttpRequest');
      } else if (status >= 400) {
        appLogger.warn(line, 'HttpRequest');
      } else {
        appLogger.log(line, 'HttpRequest');
      }
    });
    next();
  });

  app.enableShutdownHooks();

  const port = process.env.PORT || 3001;
  await app.listen(port);
  appLogger.log(
    `[BOOT] PartyTube Backend listening on http://localhost:${port} ` +
      `(env=${process.env.NODE_ENV || 'development'}, pid=${process.pid}, ` +
      `log=${appLogger.isFileLoggingEnabled() ? appLogger.getLogPath() : 'disabled'}, ` +
      `retention=${appLogger.getRetentionDays()}d)`,
    'PartyTubeBootstrap',
  );
}

bootstrap();
