"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const core_1 = require("@nestjs/core");
const app_module_1 = require("./app.module");
const common_1 = require("@nestjs/common");
const app_logger_1 = require("./common/app.logger");
const http_exception_filter_1 = require("./common/http-exception.filter");
function registerProcessLogging(logger) {
    process.on('uncaughtException', (error) => {
        logger.fatal('[SYS] Uncaught exception', error);
    });
    process.on('unhandledRejection', (reason) => {
        logger.error('[SYS] Unhandled promise rejection', reason instanceof Error ? reason : String(reason));
    });
}
async function bootstrap() {
    const appLogger = new app_logger_1.AppLogger();
    registerProcessLogging(appLogger);
    const app = await core_1.NestFactory.create(app_module_1.AppModule, {
        logger: appLogger,
    });
    app.enableCors({
        origin: '*',
        methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
        credentials: true,
    });
    app.useGlobalPipes(new common_1.ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: false,
    }));
    const httpAdapterHost = app.get(core_1.HttpAdapterHost);
    app.useGlobalFilters(new http_exception_filter_1.AllExceptionsFilter(httpAdapterHost));
    app.use((req, res, next) => {
        const start = Date.now();
        res.on('finish', () => {
            const durationMs = Date.now() - start;
            const method = req.method || 'UNKNOWN';
            const url = req.originalUrl || req.url || '';
            const status = res.statusCode;
            const line = `[HTTP] ${method} ${url} ${status} ${durationMs}ms`;
            if ((url === '/health' || url === '/api/health') && status < 400) {
                appLogger.debug(line, 'HttpRequest');
            }
            else if (status >= 500) {
                appLogger.error(line, 'HttpRequest');
            }
            else if (status >= 400) {
                appLogger.warn(line, 'HttpRequest');
            }
            else {
                appLogger.log(line, 'HttpRequest');
            }
        });
        next();
    });
    app.enableShutdownHooks();
    const port = process.env.PORT || 3001;
    await app.listen(port);
    appLogger.log(`[BOOT] PartyTube Backend listening on http://localhost:${port} ` +
        `(env=${process.env.NODE_ENV || 'development'}, pid=${process.pid}, ` +
        `log=${appLogger.isFileLoggingEnabled() ? appLogger.getLogPath() : 'disabled'}, ` +
        `retention=${appLogger.getRetentionDays()}d)`, 'PartyTubeBootstrap');
}
bootstrap();
//# sourceMappingURL=main.js.map