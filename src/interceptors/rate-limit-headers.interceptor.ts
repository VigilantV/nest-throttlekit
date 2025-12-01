import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  Optional
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import type { RateLimiterConsumeResult } from '../interfaces';

export interface RateLimitHeadersOptions {
  limitHeader?: string;
  remainingHeader?: string;
  resetHeader?: string;
  retryAfterHeader?: string;
  alwaysIncludeRetryAfter?: boolean;
}

@Injectable()
export class RateLimitHeadersInterceptor implements NestInterceptor {
  constructor(@Optional() private readonly options?: RateLimitHeadersOptions) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType<'http'>() !== 'http') {
      return next.handle();
    }

    return next.handle().pipe(
      tap({
        next: () => this.writeHeaders(context),
        error: () => this.writeHeaders(context)
      })
    );
  }

  private writeHeaders(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    const response = context.switchToHttp().getResponse();

    if (!request?.rateLimit || !response?.setHeader) {
      return;
    }

    const config = this.resolveOptions();
    const result: RateLimiterConsumeResult = request.rateLimit;

    response.setHeader(config.limitHeader, result.policy.points);
    response.setHeader(config.remainingHeader, Math.max(result.remainingPoints, 0));
    response.setHeader(config.resetHeader, Math.ceil(result.msBeforeNext / 1000));

    if (result.blocked || config.alwaysIncludeRetryAfter) {
      response.setHeader(config.retryAfterHeader, result.retryAfterSeconds);
    }
  }

  private resolveOptions() {
    return {
      limitHeader: this.options?.limitHeader ?? 'X-RateLimit-Limit',
      remainingHeader: this.options?.remainingHeader ?? 'X-RateLimit-Remaining',
      resetHeader: this.options?.resetHeader ?? 'X-RateLimit-Reset',
      retryAfterHeader: this.options?.retryAfterHeader ?? 'Retry-After',
      alwaysIncludeRetryAfter: this.options?.alwaysIncludeRetryAfter ?? false
    };
  }
}
