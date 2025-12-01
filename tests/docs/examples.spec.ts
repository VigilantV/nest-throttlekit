import { Test } from '@nestjs/testing';
import {
  Controller,
  ExecutionContext,
  Get,
  INestApplication,
  Injectable,
  MiddlewareConsumer,
  Module,
  NestModule
} from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { GqlExecutionContext } from '@nestjs/graphql';
import request from 'supertest';
import Redis from 'ioredis';
import { RateLimiterRedis } from 'rate-limiter-flexible';
import {
  RateLimit,
  RateLimitKey,
  RateLimitHeadersInterceptor,
  RateLimiterGuard,
  RateLimiterModule,
  RateLimiterService,
  SkipRateLimit,
  registerRateLimitStore
} from '../../src';
import { RATE_LIMIT_KEY_METADATA } from '../../src/constants';
import type {
  NormalizedRateLimitPolicy,
  RateLimiterModuleAsyncOptions,
  RateLimitStore
} from '../../src/interfaces';

jest.mock('ioredis', () => {
  const RedisMock = jest.requireActual('ioredis-mock');
  return {
    __esModule: true,
    default: RedisMock
  };
});

interface CreateAppOptions {
  skipAutoGuard?: boolean;
  skipAutoInterceptor?: boolean;
}

async function createAppFromModule(moduleClass: new () => unknown, options: CreateAppOptions = {}) {
  const moduleRef = await Test.createTestingModule({
    imports: [moduleClass]
  }).compile();

  const app = moduleRef.createNestApplication();
  if (!options.skipAutoGuard) {
    app.useGlobalGuards(app.get(RateLimiterGuard));
  }

  if (!options.skipAutoInterceptor) {
    app.useGlobalInterceptors(app.get(RateLimitHeadersInterceptor));
  }
  await app.init();
  return app;
}

async function ensureRateLimiterInitialized(service: RateLimiterService) {
  if (!service.getDefaultPolicy()) {
    await Promise.resolve(service.onModuleInit());
  }

  if (!service.getDefaultPolicy()) {
    throw new Error('RateLimiterService failed to initialize default policy for test');
  }
}

const asRequestTarget = (app: INestApplication) =>
  app.getHttpServer() as Parameters<typeof request>[0];

describe('Documentation examples', () => {
  describe('README quickstart', () => {
    @Controller('reports')
    @RateLimit({ policy: 'critical' })
    class ReportsController {
      @Get()
      getReports() {
        return 'ok';
      }

      @Get('export')
      @RateLimit({ points: 5, duration: 60 })
      @RateLimitKey((ctx) => ctx.switchToHttp().getRequest().user?.id ?? 'anonymous')
      exportCsv() {
        return 'csv';
      }

      @Get('health')
      @SkipRateLimit()
      health() {
        return 'healthy';
      }
    }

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
      controllers: [ReportsController]
    })
    class QuickstartModule implements NestModule {
      configure(consumer: MiddlewareConsumer) {
        consumer
          .apply((req: Record<string, unknown>, _res: unknown, next: () => void) => {
            (req as { user?: { id: string } }).user = { id: 'user-123' };
            next();
          })
          .forRoutes('*');
      }
    }

    let app: INestApplication;

    beforeAll(async () => {
      app = await createAppFromModule(QuickstartModule);
    });

    afterAll(async () => {
      await app.close();
    });

    it('allows healthy route to bypass limits', async () => {
      const server = asRequestTarget(app);
      await request(server).get('/reports/health').expect(200).expect('healthy');
    });

    it('applies controller and method decorators', async () => {
      const server = asRequestTarget(app);
      const response = await request(server).get('/reports/export').expect(200);
      expect(response.text).toBe('csv');
      expect(response.headers['x-ratelimit-limit']).toBeDefined();
      expect(response.headers['x-ratelimit-remaining']).toBeDefined();
    });
  });

  describe('docs/recipes.md', () => {
    describe('Environment-aware store selection', () => {
      it('switches stores based on environment config', async () => {
        process.env.REDIS_URL = '';

        const buildModule = () => {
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
          class ApiModule {}
          return ApiModule;
        };

        const MemoryModule = buildModule();
        const memoryApp = await createAppFromModule(MemoryModule, {
          skipAutoGuard: true,
          skipAutoInterceptor: true
        });
        const memoryService = memoryApp.get(RateLimiterService);
        await ensureRateLimiterInitialized(memoryService);
        expect(
          (await memoryService.consume('env-mem', memoryService.getDefaultPolicyName())).blocked
        ).toBe(false);
        await memoryApp.close();

        process.env.REDIS_URL = 'redis://localhost:6379';
        const RedisModule = buildModule();
        const redisApp = await createAppFromModule(RedisModule, {
          skipAutoGuard: true,
          skipAutoInterceptor: true
        });
        const redisService = redisApp.get(RateLimiterService);
        await ensureRateLimiterInitialized(redisService);
        expect(
          (await redisService.consume('env-redis', redisService.getDefaultPolicyName())).blocked
        ).toBe(false);
        await redisApp.close();

        delete process.env.REDIS_URL;
      });
    });

    describe('Async configuration with ConfigService', () => {
      const asyncFactory = ((config: ConfigService) => {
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
            onConsume: jest.fn(),
            onBlock: jest.fn()
          }
        };
      }) as RateLimiterModuleAsyncOptions['useFactory'];

      @Module({
        imports: [
          ConfigModule.forRoot({ isGlobal: true }),
          RateLimiterModule.forRootAsync({
            imports: [ConfigModule],
            inject: [ConfigService],
            useFactory: asyncFactory
          })
        ]
      })
      class AsyncConfigModule {}

      it('creates policies from config service', async () => {
        process.env.REDIS_URL = 'redis://localhost:6379';
        process.env.RATE_LIMIT_POINTS = '120';
        process.env.RATE_LIMIT_PREFIX = 'docs';

        const app = await createAppFromModule(AsyncConfigModule, {
          skipAutoGuard: true,
          skipAutoInterceptor: true
        });
        const service = app.get(RateLimiterService);
        await ensureRateLimiterInitialized(service);
        const defaultPolicy = service.getDefaultPolicyName();
        const defaultResult = await service.consume('anon', defaultPolicy);
        expect(defaultResult.policy.name).toBe('global');

        const webhooksResult = await service.consume('tenant', 'webhooks');
        expect(webhooksResult.blocked).toBe(false);

        await app.close();
        delete process.env.REDIS_URL;
        delete process.env.RATE_LIMIT_POINTS;
        delete process.env.RATE_LIMIT_PREFIX;
      });
    });

    describe('Rolling window policies', () => {
      @Module({
        imports: [
          RateLimiterModule.forRoot({
            defaultPolicy: {
              name: 'rolling-default',
              points: 2,
              duration: 2,
              strategy: 'rolling-window'
            }
          })
        ]
      })
      class RollingModule {}

      it('applies the rolling-window strategy', async () => {
        const app = await createAppFromModule(RollingModule, {
          skipAutoGuard: true,
          skipAutoInterceptor: true
        });
        const service = app.get(RateLimiterService);
        await ensureRateLimiterInitialized(service);
        const defaultPolicy = service.getDefaultPolicyName();
        await service.consume('rolling', defaultPolicy);
        await service.consume('rolling', defaultPolicy);
        const blocked = await service.consume('rolling', defaultPolicy);
        expect(blocked.blocked).toBe(true);
        await app.close();
      });
    });

    describe('Token bucket bursts', () => {
      @Module({
        imports: [
          RateLimiterModule.forRoot({
            defaultPolicy: { name: 'base', points: 5, duration: 60 }
          })
        ]
      })
      class TokenBucketModule {}

      it('supports steady rate plus reservoir bursts', async () => {
        const app = await createAppFromModule(TokenBucketModule, {
          skipAutoGuard: true,
          skipAutoInterceptor: true
        });
        const service = app.get(RateLimiterService);
        await ensureRateLimiterInitialized(service);
        service.registerPolicy({
          name: 'token-bucket-example',
          points: 5,
          duration: 1,
          strategy: 'token-bucket',
          reservoir: 10,
          reservoirRefreshInterval: 60,
          blockDuration: 30
        });

        for (let i = 0; i < 15; i += 1) {
          const result = await service.consume('bucket', 'token-bucket-example');
          expect(result.blocked).toBe(false);
        }

        const blocked = await service.consume('bucket', 'token-bucket-example');
        expect(blocked.blocked).toBe(true);
        await app.close();
      });
    });

    describe('Route overrides, weights, and key resolvers', () => {
      @Controller('reports')
      @RateLimit({ policy: 'authenticated' })
      class ReportsController {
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

      @Module({
        imports: [
          RateLimiterModule.forRoot({
            defaultPolicy: { name: 'authenticated', points: 5, duration: 60 },
            policies: [{ name: 'reports', points: 20, duration: 60, weight: 1 }]
          })
        ],
        controllers: [ReportsController]
      })
      class ReportsModule implements NestModule {
        configure(consumer: MiddlewareConsumer) {
          consumer
            .apply((req: Record<string, unknown>, _res: unknown, next: () => void) => {
              (req as { user?: { id: string } }).user = { id: 'user-123' };
              next();
            })
            .forRoutes('*');
        }
      }

      let app: INestApplication;

      beforeAll(async () => {
        app = await createAppFromModule(ReportsModule);
      });

      afterAll(async () => {
        await app.close();
      });

      it('applies weighted policies on routes', async () => {
        const server = asRequestTarget(app);
        await request(server).get('/reports').expect(200);
        await request(server).get('/reports').expect(200);
      });

      it('honors SkipRateLimit for health endpoints', async () => {
        const server = asRequestTarget(app);
        await request(server).get('/reports/health').expect(200);
      });
    });

    describe('Multi-tenant keys & middleware', () => {
      @Controller('tenants')
      class TenantController {
        @Get()
        @RateLimit({ points: 1, duration: 60 })
        list() {
          return 'ok';
        }
      }

      @Module({
        imports: [
          RateLimiterModule.forRoot({
            defaultPolicy: { name: 'tenant-default', points: 1, duration: 60 }
          })
        ],
        controllers: [TenantController]
      })
      class TenantModule implements NestModule {
        configure(consumer: MiddlewareConsumer) {
          consumer
            .apply((req: Record<string, unknown>, _res: unknown, next: () => void) => {
              const incoming = req as {
                headers?: Record<string, string>;
                user?: { tenantId?: string };
                rateLimitKey?: string;
                ip?: string;
              };
              const tenantId = incoming.headers?.['x-tenant-id'] ?? null;
              incoming.user = { tenantId: tenantId ?? undefined };
              incoming.rateLimitKey = incoming.user?.tenantId ?? incoming.ip ?? 'anonymous';
              next();
            })
            .forRoutes('*');
        }
      }

      let app: INestApplication;

      beforeAll(async () => {
        app = await createAppFromModule(TenantModule);
      });

      afterAll(async () => {
        await app.close();
      });

      it('separates tenants via custom keys', async () => {
        const server = asRequestTarget(app);
        await request(server).get('/tenants').set('x-tenant-id', 'alpha').expect(200);
        await request(server).get('/tenants').set('x-tenant-id', 'beta').expect(200);
      });

      it('supports GraphQL resolvers for keys', () => {
        class GraphController {
          @RateLimitKey((context) => {
            const req = GqlExecutionContext.create(context).getContext().req;
            return req.user?.id ?? 'anonymous';
          })
          handler(this: void) {
            return 'ok';
          }
        }

        const generator = Reflect.getMetadata(
          RATE_LIMIT_KEY_METADATA,
          GraphController.prototype.handler
        );

        const mockContext = {} as ExecutionContext;
        const spy = jest
          .spyOn(GqlExecutionContext, 'create')
          .mockReturnValue({ getContext: () => ({ req: { user: { id: 'user-1' } } }) } as never);

        expect(generator(mockContext)).toBe('user-1');
        spy.mockRestore();
      });
    });

    describe('Registering custom stores', () => {
      class ValkeyStore implements RateLimitStore {
        readonly name = 'valkey';

        constructor(private readonly client = new Redis(process.env.VALKEY_URL ?? '')) {}

        create(policy: NormalizedRateLimitPolicy) {
          return new RateLimiterRedis({
            storeClient: this.client,
            keyPrefix: `valkey:${policy.name}`,
            points: policy.points,
            duration: policy.duration,
            blockDuration: policy.blockDuration ?? 0
          });
        }
      }

      beforeAll(() => {
        registerRateLimitStore('valkey', () => new ValkeyStore());
      });

      @Module({
        imports: [
          RateLimiterModule.forRoot({
            defaultPolicy: { name: 'global', points: 3, duration: 60 },
            store: { type: 'valkey' }
          })
        ]
      })
      class ValkeyExampleModule {}

      it('consumes tokens via the custom store', async () => {
        const app = await createAppFromModule(ValkeyExampleModule, {
          skipAutoGuard: true,
          skipAutoInterceptor: true
        });
        const service = app.get(RateLimiterService);
        await ensureRateLimiterInitialized(service);
        const result = await service.consume('custom-store', service.getDefaultPolicyName());
        expect(result.blocked).toBe(false);
        await app.close();
      });
    });

    describe('Telemetry with events', () => {
      let telemetryHandlers: { onConsume: jest.Mock; onBlock: jest.Mock };

      @Module({
        imports: [
          RateLimiterModule.forRoot({
            defaultPolicy: { name: 'global', points: 1, duration: 60 },
            events: {
              onConsume: (...args) => telemetryHandlers.onConsume(...args),
              onBlock: (...args) => telemetryHandlers.onBlock(...args)
            }
          })
        ]
      })
      class TelemetryModule {}

      it('emits consume/block hooks', async () => {
        telemetryHandlers = {
          onConsume: jest.fn(),
          onBlock: jest.fn()
        };

        const app = await createAppFromModule(TelemetryModule, {
          skipAutoGuard: true,
          skipAutoInterceptor: true
        });
        const service = app.get(RateLimiterService);
        await ensureRateLimiterInitialized(service);
        const telemetryPolicy = service.getDefaultPolicyName();
        await service.consume('telemetry', telemetryPolicy);
        await service.consume('telemetry', telemetryPolicy);

        expect(telemetryHandlers.onConsume).toHaveBeenCalled();
        expect(telemetryHandlers.onBlock).toHaveBeenCalled();
        await app.close();
      });
    });

    describe('Response headers via interceptor', () => {
      it('applies custom header names', async () => {
        @Controller('headers')
        class HeadersController {
          @Get()
          @RateLimit({ points: 1, duration: 60 })
          endpoint() {
            return 'ok';
          }
        }

        @Module({
          imports: [
            RateLimiterModule.forRoot({
              defaultPolicy: { name: 'headers', points: 1, duration: 60 }
            })
          ],
          controllers: [HeadersController],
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
          ]
        })
        class HeadersModule {}

        const app = await createAppFromModule(HeadersModule, { skipAutoInterceptor: true });
        const server = asRequestTarget(app);
        const response = await request(server).get('/headers').expect(200);
        expect(response.headers['x-plan-limit']).toBeDefined();
        expect(response.headers['x-plan-retry']).toBeDefined();
        await app.close();
      });
    });

    describe('Programmatic consumption & queues', () => {
      interface ReportJob {
        tenantId: string;
        run: jest.Mock;
      }

      @Injectable()
      class ReportJobHandler {
        constructor(private readonly rateLimiter: RateLimiterService) {}

        onModuleInit() {
          if (!this.rateLimiter.hasPolicy('jobs')) {
            this.rateLimiter.registerPolicy({
              name: 'jobs',
              points: 2,
              duration: 60,
              strategy: 'rolling-window'
            });
          }
        }

        async handle(job: ReportJob) {
          const key = `job:${job.tenantId}`;
          const result = await this.rateLimiter.consume(key, 'jobs');
          if (result.blocked) {
            return;
          }
          await job.run();
        }
      }

      @Module({
        imports: [
          RateLimiterModule.forRoot({
            defaultPolicy: { name: 'global', points: 10, duration: 60 }
          })
        ],
        providers: [ReportJobHandler]
      })
      class JobsModule {}

      it('throttles scheduled jobs', async () => {
        const moduleRef = await Test.createTestingModule({
          imports: [JobsModule]
        }).compile();

        const app = moduleRef.createNestApplication();
        await app.init();
        const handler = app.get(ReportJobHandler);
        await ensureRateLimiterInitialized(app.get(RateLimiterService));
        handler.onModuleInit();

        const job: ReportJob = { tenantId: 'a', run: jest.fn() };
        await handler.handle(job);
        await handler.handle(job);
        await handler.handle(job);

        expect(job.run).toHaveBeenCalledTimes(2);
        await app.close();
      });

      it('gates queue processors', async () => {
        interface QueueJob {
          tenantId: string;
          release: jest.Mock;
          run: jest.Mock;
        }

        @Injectable()
        class ReportJobProcessor {
          constructor(private readonly rateLimiter: RateLimiterService) {}

          async handle(job: QueueJob) {
            const key = `job:${job.tenantId}`;
            const result = await this.rateLimiter.consume(key, 'critical');
            if (result.blocked) {
              job.release(result.retryAfterSeconds);
              return;
            }
            await job.run();
          }
        }

        @Module({
          imports: [
            RateLimiterModule.forRoot({
              defaultPolicy: { name: 'global', points: 10, duration: 60 },
              policies: [{ name: 'critical', points: 1, duration: 60 }]
            })
          ],
          providers: [ReportJobProcessor]
        })
        class QueueModule {}

        const app = await createAppFromModule(QueueModule, {
          skipAutoGuard: true,
          skipAutoInterceptor: true
        });
        const service = app.get(RateLimiterService);
        await ensureRateLimiterInitialized(service);
        const processor = app.get(ReportJobProcessor);
        const job: QueueJob = { tenantId: 'tenant', release: jest.fn(), run: jest.fn() };
        await processor.handle(job);
        await processor.handle(job);
        expect(job.run).toHaveBeenCalledTimes(1);
        expect(job.release).toHaveBeenCalledTimes(1);
        await app.close();
      });
    });
  });
});
