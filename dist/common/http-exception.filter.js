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
var AllExceptionsFilter_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AllExceptionsFilter = void 0;
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
let AllExceptionsFilter = AllExceptionsFilter_1 = class AllExceptionsFilter {
    constructor(httpAdapterHost) {
        this.httpAdapterHost = httpAdapterHost;
        this.logger = new common_1.Logger(AllExceptionsFilter_1.name);
    }
    catch(exception, host) {
        const { httpAdapter } = this.httpAdapterHost;
        const ctx = host.switchToHttp();
        const request = ctx.getRequest();
        const response = ctx.getResponse();
        const isHttpException = exception instanceof common_1.HttpException;
        const status = isHttpException ? exception.getStatus() : common_1.HttpStatus.INTERNAL_SERVER_ERROR;
        const method = request?.method || 'UNKNOWN';
        const url = request?.originalUrl || request?.url || '';
        if (status >= 500) {
            this.logger.error(`[HTTP] ${method} ${url} -> ${status}`, exception instanceof Error ? exception : String(exception));
        }
        else if (status >= 400) {
            const msg = isHttpException ? this.extractMessage(exception.getResponse()) : String(exception);
            this.logger.warn(`[HTTP] ${method} ${url} -> ${status}: ${msg}`);
        }
        const responseBody = isHttpException
            ? this.normalizeHttpResponse(status, exception.getResponse())
            : {
                statusCode: common_1.HttpStatus.INTERNAL_SERVER_ERROR,
                message: 'Internal server error',
            };
        httpAdapter.reply(response, responseBody, status);
    }
    normalizeHttpResponse(status, res) {
        if (typeof res === 'string') {
            return { statusCode: status, message: res };
        }
        return res;
    }
    extractMessage(res) {
        if (typeof res === 'string')
            return res;
        if (res && typeof res === 'object' && 'message' in res) {
            const message = res.message;
            return Array.isArray(message) ? message.join('; ') : String(message);
        }
        return 'Request failed';
    }
};
exports.AllExceptionsFilter = AllExceptionsFilter;
exports.AllExceptionsFilter = AllExceptionsFilter = AllExceptionsFilter_1 = __decorate([
    (0, common_1.Catch)(),
    __metadata("design:paramtypes", [core_1.HttpAdapterHost])
], AllExceptionsFilter);
//# sourceMappingURL=http-exception.filter.js.map