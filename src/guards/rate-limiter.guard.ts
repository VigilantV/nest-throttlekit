import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  RATE_LIMIT_KEY_METADATA,
  RATE_LIMIT_METADATA,
  RATE_LIMIT_SKIP_METADATA
} from '../constants';
import type { RateLimitDecoratorOptions } from '../decorators';
import type { RateLimitKeyGenerator, RateLimitPolicy } from '../interfaces';
import { RateLimiterService } from '../rate-limiter.service';
import type { RateLimiterConsumeResult } from '../interfaces';

@Injectable()
export class RateLimiterGuard implements CanActivate {
  private readonly inlinePolicyCache = new WeakMap<Function, string>();
  private inlinePolicySequence = 0;

  constructor(
    private readonly reflector: Reflector,
    private readonly rateLimiterService: RateLimiterService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.shouldSkip(context)) {
      return true;
    }

    const decoratorOptions = this.getDecoratorOptions(context);
    const policyName = this.resolvePolicyName(context, decoratorOptions);
    const key = await this.resolveKey(context, decoratorOptions);
    const weight = this.getRequestWeight(decoratorOptions);

    const result = await this.rateLimiterService.consume(key, policyName, weight);
    this.attachResult(context, result);
    this.applyHeaders(context, result);

    if (result.blocked) {
      throw new HttpException(
        {
          message: 'Too many requests',
          retryAfter: result.retryAfterSeconds,
          policy: policyName,
          key
        },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    return true;
  }

  private shouldSkip(context: ExecutionContext) {
    return Boolean(
      this.reflector.getAllAndOverride<boolean>(RATE_LIMIT_SKIP_METADATA, [
        context.getHandler(),
        context.getClass()
      ])
    );
  }

  private getDecoratorOptions(context: ExecutionContext): RateLimitDecoratorOptions | undefined {
    const classOptions = this.reflector.get<RateLimitDecoratorOptions>(
      RATE_LIMIT_METADATA,
      context.getClass()
    );
    const methodOptions = this.reflector.get<RateLimitDecoratorOptions>(
      RATE_LIMIT_METADATA,
      context.getHandler()
    );

    if (!classOptions) {
      return methodOptions;
    }

    if (!methodOptions) {
      return classOptions;
    }

    if (this.isInlinePolicy(methodOptions)) {
      const { policy: ignoredPolicy, ...classFallback } = classOptions;
      void ignoredPolicy;
      return {
        ...classFallback,
        ...methodOptions
      };
    }

    return {
      ...classOptions,
      ...methodOptions
    };
  }

  private resolvePolicyName(
    context: ExecutionContext,
    options?: RateLimitDecoratorOptions
  ): string {
    if (options?.policy) {
      return options.policy;
    }

    if (this.isInlinePolicy(options)) {
      return this.registerInlinePolicy(context, options!);
    }

    return this.rateLimiterService.getDefaultPolicyName();
  }

  private async resolveKey(
    context: ExecutionContext,
    options?: RateLimitDecoratorOptions
  ): Promise<string> {
    const decoratorKeyGenerator = this.getCustomKeyGenerator(context);
    if (decoratorKeyGenerator) {
      return decoratorKeyGenerator(context);
    }

    if (options?.keyGenerator) {
      return options.keyGenerator(context);
    }

    if (context.getType<'http' | 'rpc' | 'ws'>() === 'http') {
      const request = context.switchToHttp().getRequest();
      return (
        request?.rateLimitKey ??
        request?.ip ??
        request?.headers?.['x-forwarded-for'] ??
        request?.socket?.remoteAddress ??
        'anonymous'
      );
    }

    return `${context.getClass().name}:${context.getHandler().name}`;
  }

  private registerInlinePolicy(context: ExecutionContext, options: RateLimitDecoratorOptions) {
    const handler = context.getHandler();
    const cached = this.inlinePolicyCache.get(handler);
    if (cached) {
      return cached;
    }

    const basePolicy =
      this.rateLimiterService.getDefaultPolicy() ??
      ({
        points: 10,
        duration: 60,
        weight: 1
      } as RateLimitPolicy);

    const policyName = `inline:${++this.inlinePolicySequence}`;

    const policy: RateLimitPolicy = {
      ...basePolicy,
      ...options,
      name: policyName
    };

    this.rateLimiterService.registerPolicy(policy);
    this.inlinePolicyCache.set(handler, policyName);

    return policyName;
  }

  private isInlinePolicy(options?: RateLimitDecoratorOptions) {
    if (!options) {
      return false;
    }

    const { policy, points, duration, blockDuration, strategy, weight } = options;
    if (policy) {
      return false;
    }

    return Boolean(points || duration || blockDuration || strategy || weight);
  }

  private attachResult(context: ExecutionContext, result: RateLimiterConsumeResult) {
    if (context.getType<'http' | 'rpc' | 'ws'>() === 'http') {
      const request = context.switchToHttp().getRequest();
      if (request) {
        request.rateLimit = result;
      }
    }
  }

  private applyHeaders(context: ExecutionContext, result: RateLimiterConsumeResult) {
    if (context.getType<'http' | 'rpc' | 'ws'>() !== 'http') {
      return;
    }

    const response = context.switchToHttp().getResponse();
    if (!response?.setHeader) {
      return;
    }

    response.setHeader('X-RateLimit-Limit', result.policy.points);
    response.setHeader('X-RateLimit-Remaining', Math.max(result.remainingPoints, 0));
    response.setHeader('X-RateLimit-Reset', Math.ceil(result.msBeforeNext / 1000));

    if (result.blocked) {
      response.setHeader('Retry-After', result.retryAfterSeconds);
    }
  }

  private getCustomKeyGenerator(context: ExecutionContext): RateLimitKeyGenerator | undefined {
    return this.reflector.getAllAndOverride<RateLimitKeyGenerator>(RATE_LIMIT_KEY_METADATA, [
      context.getHandler(),
      context.getClass()
    ]);
  }

  private getRequestWeight(options?: RateLimitDecoratorOptions) {
    if (this.isInlinePolicy(options)) {
      return 1;
    }

    return options?.weight ?? 1;
  }
}
