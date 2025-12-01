import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import request from 'supertest';
import { Test } from '@nestjs/testing';
import {
  RateLimiterGuard,
  RateLimiterModule,
  RateLimit,
  RateLimitHeadersInterceptor,
  RateLimitKey,
  SkipRateLimit
} from '../src';

@RateLimit({ points: 3, duration: 60 })
@Controller()
class SampleController {
  @Get()
  @RateLimit({ points: 1, duration: 60 })
  getHello() {
    return 'hello';
  }

  @Get('merge')
  @RateLimit({ weight: 2 })
  getMerged() {
    return 'merged';
  }

  @Get('key')
  @RateLimit({ points: 1, duration: 60 })
  @RateLimitKey((context) => {
    const request = context.switchToHttp().getRequest();
    const header = request.headers['x-api-key'];
    if (Array.isArray(header)) {
      return header[0] ?? 'anonymous';
    }
    return header ?? 'anonymous';
  })
  getKey() {
    return 'keyed';
  }

  @Get('skip')
  @SkipRateLimit()
  getSkip() {
    return 'world';
  }
}

@RateLimit({ policy: 'critical' })
@Controller('policy')
class PolicyOverrideController {
  @Get()
  @RateLimit({ points: 1, duration: 60 })
  inlineOverride() {
    return 'inline';
  }
}

@Module({
  imports: [
    RateLimiterModule.forRoot({
      defaultPolicy: { points: 5, duration: 60 }
    })
  ],
  controllers: [SampleController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: RateLimiterGuard
    }
  ]
})
class SampleModule {}

@Module({
  imports: [
    RateLimiterModule.forRoot({
      defaultPolicy: { points: 5, duration: 60 }
    })
  ],
  controllers: [SampleController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: RateLimiterGuard
    },
    {
      provide: APP_INTERCEPTOR,
      useFactory: () =>
        new RateLimitHeadersInterceptor({
          limitHeader: 'X-Test-Limit',
          remainingHeader: 'X-Test-Remaining',
          resetHeader: 'X-Test-Reset',
          retryAfterHeader: 'X-Test-Retry'
        })
    }
  ]
})
class SampleModuleWithInterceptor {}

@Module({
  imports: [
    RateLimiterModule.forRoot({
      defaultPolicy: { points: 5, duration: 60 },
      policies: [{ name: 'critical', points: 10, duration: 60 }]
    })
  ],
  controllers: [PolicyOverrideController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: RateLimiterGuard
    }
  ]
})
class PolicyOverrideModule {}

describe('RateLimiterGuard', () => {
  it('blocks when threshold exceeded', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SampleModule]
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    const server = app.getHttpServer() as Parameters<typeof request>[0];

    await request(server).get('/').expect(200);
    await request(server).get('/').expect(429);

    await app.close();
  });

  it('allows requests when SkipRateLimit is present', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SampleModule]
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    const server = app.getHttpServer() as Parameters<typeof request>[0];

    await request(server).get('/skip').expect(200);
    await request(server).get('/skip').expect(200);

    await app.close();
  });
  it('merges class and method rate limit metadata', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SampleModule]
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    const server = app.getHttpServer() as Parameters<typeof request>[0];

    await request(server).get('/merge').expect(200);
    await request(server).get('/merge').expect(429);

    await app.close();
  });

  it('uses RateLimitKey metadata to derive keys', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SampleModule]
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    const server = app.getHttpServer() as Parameters<typeof request>[0];

    await request(server).get('/key').set('x-api-key', 'alpha').expect(200);
    await request(server).get('/key').set('x-api-key', 'bravo').expect(200);
    await request(server).get('/key').set('x-api-key', 'alpha').expect(429);

    await app.close();
  });

  it('applies standard rate limit headers', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SampleModule]
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    const server = app.getHttpServer() as Parameters<typeof request>[0];

    const success = await request(server).get('/');
    expect(success.headers['x-ratelimit-limit']).toBe('1');
    expect(success.headers['x-ratelimit-remaining']).toBeDefined();
    expect(success.headers['x-ratelimit-reset']).toBeDefined();

    const blocked = await request(server).get('/');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();

    await app.close();
  });

  it('supports custom header names via interceptor', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SampleModuleWithInterceptor]
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    const server = app.getHttpServer() as Parameters<typeof request>[0];

    const success = await request(server).get('/');
    expect(success.headers['x-test-limit']).toBe('1');
    expect(success.headers['x-test-remaining']).toBeDefined();
    expect(success.headers['x-test-reset']).toBeDefined();

    await app.close();
  });

  it('prefers inline policies over inherited named policies', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PolicyOverrideModule]
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    const server = app.getHttpServer() as Parameters<typeof request>[0];

    await request(server).get('/policy').expect(200);
    await request(server).get('/policy').expect(429);

    await app.close();
  });
});
