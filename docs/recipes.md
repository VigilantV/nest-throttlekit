# Recipes

Practical guides for composing Nest Throttlekit in real services.

## Environment-aware store selection

Stay in memory for single-node deployments, then switch to Redis automatically when a shared cache is available.

```ts
import { Module } from '@nestjs/common';
import { RateLimiterModule } from 'nest-throttlekit';
import Redis from 'ioredis';

const redisClient = process.env.REDIS_URL ? new Redis(process.env.REDIS_URL) : undefined;

@Module({
  imports: [
    RateLimiterModule.forRoot({
      defaultPolicy: { name: 'api', points: 100, duration: 60 },
      store: redisClient
        ? {
        type: 'redis',
            options: { storeClient: redisClient, keyPrefix: 'api-rate-limit' }
        }
        : { type: 'memory' }
    })
  ]
})
export class ApiModule {}
```

## Async configuration with ConfigService

Load policies, stores, and telemetry preferences directly from your centralized config.

```ts
import { ConfigModule, ConfigService } from '@nestjs/config';
import { RateLimiterModule } from 'nest-throttlekit';

RateLimiterModule.forRootAsync({
  imports: [ConfigModule],
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    defaultPolicy: {
      name: 'global',
      points: config.get('rateLimit.defaultPoints', 60),
      duration: config.get('rateLimit.defaultDuration', 60),
      strategy: 'rolling-window'
    },
    policies: config.get('rateLimit.policies'),
    store: config.get('rateLimit.store'),
    events: config.get('rateLimit.events')
  })
});
```

## Rolling window policies

Need to smooth spikes without touching Redis? Use the rolling/sliding strategy to keep a sliding window in memory.

```ts
RateLimiterModule.forRoot({
  defaultPolicy: {
    name: 'rolling-default',
    points: 20,
    duration: 10,
    strategy: 'rolling-window' // 'sliding-window' works too
  }
});
```

## Token bucket bursts

Token buckets give you steady flow plus a burst allowance that refills on a cadence.

```ts
@RateLimit({
  strategy: 'token-bucket',
  points: 5,
  duration: 1,
  reservoir: 10,
  reservoirRefreshInterval: 60,
  blockDuration: 30
})
```

The example above allows 5 req/s sustained plus a 10 request burst every minute, blocking for 30 seconds when exceeded.

## Route overrides, weights, and key resolvers

Layer class-level defaults with per-handler overrides, add weights for “expensive” handlers, and supply custom key generators when IP-based keys don’t cut it.

```ts
@Controller('reports')
@RateLimit({ policy: 'authenticated' })
export class ReportsController {
  @Get()
  list() {
    return 'ok';
  }

  @Get('export')
  @RateLimit({ points: 1, duration: 60, weight: 3 })
  @RateLimitKey((ctx) => ctx.switchToHttp().getRequest().user.id)
  exportCsv() {
    return 'csv';
  }

  @Get('health')
  @SkipRateLimit()
  health() {
    return 'healthy';
  }
}
```

## Multi-tenant keys & middleware

The guard checks `req.rateLimitKey` before falling back to IP. Set it in middleware for HTTP and use `@RateLimitKey` for other transports.

```ts
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

declare module 'express-serve-static-core' {
  interface Request {
    user?: { tenantId?: string };
    rateLimitKey?: string;
  }
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.use((req, _res, next) => {
    req.rateLimitKey = req.user?.tenantId ?? req.ip ?? 'anonymous';
    next();
  });

  await app.listen(3000);
}
```

```ts
import { GqlExecutionContext } from '@nestjs/graphql';

@Resolver(() => Report)
export class ReportsResolver {
  @Query(() => [Report])
  @RateLimitKey((context) => {
    const gql = GqlExecutionContext.create(context);
    return gql.getContext().req.user?.id ?? 'anonymous';
  })
  listReports() {
    return [];
  }
}
```

## Registering custom stores

Any backend that can return a `RateLimiterAbstract` can live behind the registry. Register once, then use `{ type: 'priority' }` in your module config.

```ts
import { registerRateLimitStore, RateLimitStore } from 'nest-throttlekit';
import { RateLimiterMemory } from 'rate-limiter-flexible';

class PriorityStore implements RateLimitStore {
  readonly name = 'priority';
  create(policy) {
    return new RateLimiterMemory({
      points: policy.points,
      duration: policy.duration,
      blockDuration: policy.blockDuration ?? 0,
      keyPrefix: `priority:${policy.name}`
    });
  }
}

registerRateLimitStore('priority', () => new PriorityStore());

RateLimiterModule.forRoot({
  defaultPolicy: { name: 'global', points: 100, duration: 60 },
  store: { type: 'priority' }
});
```

## Telemetry with events

Tap into `onConsume` / `onBlock` to feed logs, metrics, or tracing.

```ts
RateLimiterModule.forRoot({
  defaultPolicy: { name: 'global', points: 80, duration: 60 },
  events: {
    onConsume: (result) =>
      console.log('remaining', {
        policy: result.policy.name,
        remaining: result.remainingPoints
      }),
    onBlock: (result) =>
      console.warn('rate_limit.blocked', {
        policy: result.policy.name,
        retryAfter: result.retryAfterSeconds
      })
  }
});
```

## Response headers via interceptor

Need custom header names or always-on `Retry-After`? Provide your own instance of `RateLimitHeadersInterceptor`.

```ts
providers: [
  {
    provide: APP_INTERCEPTOR,
    useFactory: () =>
      new RateLimitHeadersInterceptor({
        limitHeader: 'X-Plan-Limit',
        remainingHeader: 'X-Plan-Remaining',
        resetHeader: 'X-Plan-Reset',
        retryAfterHeader: 'X-Plan-Retry',
        alwaysIncludeRetryAfter: true
      })
  }
];
```

## Programmatic consumption & queues

Inject `RateLimiterService` to gate background jobs, streaming consumers, or anything outside Nest’s HTTP pipeline.

```ts
@Injectable()
export class ReportJobProcessor {
  constructor(private readonly rateLimiter: RateLimiterService) {}

  async handle(job: ReportJob) {
    const key = `job:${job.tenantId}`;
    const result = await this.rateLimiter.consume(key, 'critical');
    if (result.blocked) {
      job.release(result.retryAfterSeconds);
      return;
    }
    await job.run();
  }
}
```

