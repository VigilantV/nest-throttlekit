# Nest Throttlekit

Nest Throttlekit is the “drop it in and stop worrying” rate limiter for NestJS. It wraps `rate-limiter-flexible` with friendly modules, decorators, and guards so you can protect routes, wire up stores, and keep contributors productive without digging through boilerplate.

## Highlights

- **Swap strategies per route.** Pick fixed window, rolling/sliding window, or token bucket (with burst reservoirs) from a single module config.
- **Stores without drama.** Memory and Redis backends are built in, and the registry pattern lets you 
plug in anything else with a few lines.
- **Config from anywhere.** Use sync or async `forRoot`, inject ConfigService, and wire event hooks so secrets and CI stay tidy.
- **Decorator-first DX.** `@RateLimit`, `@RateLimitKey`, and `@SkipRateLimit` pair with the guard + headers interceptor so intent lives next to your controllers.
- **Actionable signals.** Every response includes `X-RateLimit-*` (and optional `Retry-After`), while `onConsume`/`onBlock` events feed logs or metrics.
- **Ready-to-run repo.** Lint/test/build scripts, docs, smoke tests, and the `examples/basic-rest` Nest app make it easy to try changes or demo the package.

## Quickstart

```bash
# library + runtime deps
npm install nest-throttlekit rate-limiter-flexible reflect-metadata

# ensure your Nest project already has the peer dependencies
npm install @nestjs/common @nestjs/core
```

```ts
// app.module.ts
import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import {
  RateLimiterModule,
  RateLimiterGuard,
  RateLimitHeadersInterceptor
} from 'nest-throttlekit';

@Module({
  imports: [
    RateLimiterModule.forRoot({
      defaultPolicy: {
        name: 'global',
        points: 100,
        duration: 60,
        strategy: 'token-bucket',
        reservoir: 25
      },
      policies: [{ name: 'critical', points: 10, duration: 5, strategy: 'rolling-window' }],
      store: { type: 'memory' }
    })
  ],
  providers: [
    { provide: APP_GUARD, useExisting: RateLimiterGuard },
    { provide: APP_INTERCEPTOR, useExisting: RateLimitHeadersInterceptor }
  ]
})
export class AppModule {}
```

```ts
// reports.controller.ts
@Controller('reports')
@RateLimit({ policy: 'critical' })
export class ReportsController {
  @Get()
  getReports() {
    return 'ok';
  }

  @Get('export')
  @RateLimit({ points: 5, duration: 60 })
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

## Usage playbook

### Async configuration + secrets

Keep environment-specific policies and credentials inside your config layer by using `forRootAsync`. Switch stores, tune limits, or wire telemetry hooks without touching module code.

```ts
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { RateLimiterModule } from 'nest-throttlekit';
import Redis from 'ioredis';

@Module({
  imports: [
    ConfigModule.forRoot(),
    RateLimiterModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const redisUrl = config.get<string>('REDIS_URL');
        return {
          defaultPolicy: {
            name: 'global',
            points: config.get<number>('RATE_LIMIT_POINTS', 100),
            duration: 60,
            strategy: 'rolling-window'
          },
          policies: [
            { name: 'login', points: 5, duration: 60, blockDuration: 300 },
            { name: 'reports', points: 40, duration: 10, weight: 2 },
            {
              name: 'webhooks',
              points: 100,
              duration: 60,
              strategy: 'token-bucket',
              reservoir: 50,
              reservoirRefreshInterval: 300
            }
          ],
          store: redisUrl
            ? {
                type: 'redis',
                options: {
                  storeClient: new Redis(redisUrl),
                  keyPrefix: config.get('RATE_LIMIT_PREFIX', 'api-rate-limit')
                }
              }
            : { type: 'memory' },
          events: {
            onConsume: (result) =>
              console.debug(`policy=${result.policy.name} remaining=${result.remainingPoints}`),
            onBlock: (result) =>
              console.warn(`blocked policy=${result.policy.name} retry=${result.retryAfterSeconds}s`)
          }
        };
      }
    })
  ]
})
export class AppModule {}
```

### Targeted examples live in `docs/`

To keep the README focused, the rest of the examples now live in `docs/recipes.md`. Head there for ready-to-paste snippets covering:

- Per-route overrides (`@RateLimit`, `@RateLimitKey`, `@SkipRateLimit`) and weighted policies
- HTTP/GraphQL/queue key strategies and multi-tenant middleware
- Custom stores (memory vs Redis vs registry additions) and telemetry hooks
- Programmatic `RateLimiterService` usage in jobs or background workers
- Response-header customization and smoke-test friendly setups

Each recipe mirrors a real test case in `tests/docs/examples.spec.ts`, so you can trust it compiles as-is.

## Configuration surface

| Option | Description |
| --- | --- |
| `defaultPolicy` | Fallback policy when a route doesn’t ask for something else. Required. |
| `policies` | Extra named policies you can reference from decorators (`policy: 'critical'`). |
| `store` | Either a `RateLimitStore` instance or `{ type, options }` to pull from the registry (`memory`, `redis`, or your own). |
| `events` | Optional `{ onConsume, onBlock }` callbacks if you want to log or emit metrics. |

Need another backend? Register it once and reference it by name:

```ts
registerRateLimitStore('valkey', (options) => new ValkeyStore(options));
```

## Picking a strategy

- **Fixed window** (default) – simple counters for coarse-grained limits.
- **Rolling window / sliding window** – sliding window handled in-process; handy for smoothing bursty traffic without Redis (`'sliding-window'` is an alias).
- **Token bucket + reservoir** – steady throughput with a burst allowance that refills every `reservoirRefreshInterval` seconds.

## Headers, logs, and other signals

- `RateLimiterGuard` automatically sets `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `Retry-After` (when blocked) and stashes the raw result on `request.rateLimit`.
- `RateLimitHeadersInterceptor` lets you rename those headers or always send `Retry-After`, even on successful responses.
- Event hooks receive the full consume result, so dumping to a logger or metrics backend is a one-liner:

```ts
RateLimiterModule.forRoot({
  defaultPolicy: { points: 50, duration: 60 },
  events: {
    onConsume: (result) =>
      logger.debug(`policy=${result.policy.name} remaining=${result.remainingPoints}`),
    onBlock: (result) => metrics.increment('rate_limit.blocked', { policy: result.policy.name })
  }
});
```

## Docs & examples

- [`docs/recipes.md`](https://github.com/VigilantV/nest-throttlekit/blob/main/docs/recipes.md) – bite-sized guides for common setups (memory vs Redis, rolling windows, custom stores, header tweaks).
- [`examples/basic-rest`](https://github.com/VigilantV/nest-throttlekit/tree/main/examples/basic-rest) – a tiny Nest app pointing at the package via `file:../..` so you can play with changes locally.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run lint` | Runs ESLint with the shared TypeScript config. |
| `npm run test` | Jest unit + integration suites. |
| `npm run build` | Emits CJS + ESM bundles into `dist/`. |
| `npm run smoke:example` | Fires the comprehensive rate-limit smoke script (server must be running). |
| `npm run format` | Prettier across `src/` and `tests/`. |
| `npm run verify` | Lint → test → build (mirrors CI). |

## License

MIT

