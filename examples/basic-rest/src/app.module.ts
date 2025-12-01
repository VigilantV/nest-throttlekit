import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import Redis from 'ioredis';
import { RateLimiterModule, RateLimiterGuard, RateLimitHeadersInterceptor } from 'nest-throttlekit';
import { AppController } from './app.controller';

const redisUrl = process.env.REDIS_URL;
const rateLimitStore = redisUrl
  ? {
      type: 'redis' as const,
      options: {
        storeClient: new Redis(redisUrl),
        keyPrefix: process.env.RATE_LIMIT_PREFIX ?? 'basic-rest'
      }
    }
  : { type: 'memory' as const };

const logEvents = process.env.RATE_LIMIT_LOG === 'true';

@Module({
  imports: [
    RateLimiterModule.forRoot({
      defaultPolicy: {
        name: 'fixed-basic',
        points: 20,
        duration: 60,
        strategy: 'fixed-window'
      },
      policies: [
        {
          name: 'rolling-rapid',
          points: 6,
          duration: 10,
          strategy: 'rolling-window'
        },
        {
          name: 'token-burst',
          points: 5,
          duration: 1,
          strategy: 'token-bucket',
          reservoir: 3,
          reservoirRefreshInterval: 10
        }
      ],
      store: rateLimitStore,
      events: logEvents
        ? {
            onConsume: (result) => {
              // eslint-disable-next-line no-console
              console.debug(
                `[rate-limit] policy=${result.policy.name} remaining=${result.remainingPoints}`
              );
            },
            onBlock: (result) => {
              // eslint-disable-next-line no-console
              console.warn(
                `[rate-limit] blocked policy=${result.policy.name} retryAfter=${result.retryAfterSeconds}s`
              );
            }
          }
        : undefined
    })
  ],
  controllers: [AppController],
  providers: [
    Reflector,
    {
      provide: APP_GUARD,
      useClass: RateLimiterGuard
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: RateLimitHeadersInterceptor
    }
  ]
})
export class AppModule {}
