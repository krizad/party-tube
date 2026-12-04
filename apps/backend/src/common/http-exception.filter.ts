import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<{ method?: string; originalUrl?: string; url?: string }>();
    const response = ctx.getResponse();

    const isHttpException = exception instanceof HttpException;
    const status = isHttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

    const method = request?.method || 'UNKNOWN';
    const url = request?.originalUrl || request?.url || '';

    if (status >= 500) {
      this.logger.error(
        `[HTTP] ${method} ${url} -> ${status}`,
        exception instanceof Error ? exception : String(exception),
      );
    } else if (status >= 400) {
      const msg = isHttpException ? this.extractMessage(exception.getResponse()) : String(exception);
      this.logger.warn(`[HTTP] ${method} ${url} -> ${status}: ${msg}`);
    }

    const responseBody = isHttpException
      ? this.normalizeHttpResponse(status, exception.getResponse())
      : {
          statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
          message: 'Internal server error',
        };

    httpAdapter.reply(response, responseBody, status);
  }

  private normalizeHttpResponse(status: number, res: string | object): object {
    if (typeof res === 'string') {
      return { statusCode: status, message: res };
    }
    return res;
  }

  private extractMessage(res: string | object): string {
    if (typeof res === 'string') return res;
    if (res && typeof res === 'object' && 'message' in res) {
      const message = (res as { message?: unknown }).message;
      return Array.isArray(message) ? message.join('; ') : String(message);
    }
    return 'Request failed';
  }
}
