import { RateLimiterRedis, type IRateLimiterRedisOptions } from 'rate-limiter-flexible';
import type { NormalizedRateLimitPolicy, RateLimitStore } from '../interfaces';

export interface RedisRateLimitStoreOptions extends Omit<
  IRateLimiterRedisOptions,
  'points' | 'duration' | 'blockDuration'
> {
  storeClient: IRateLimiterRedisOptions['storeClient'];
}

export class RedisRateLimitStore implements RateLimitStore {
  readonly name = 'redis';

  constructor(private readonly options: RedisRateLimitStoreOptions) {
    if (!options?.storeClient) {
      throw new Error('RedisRateLimitStore requires a storeClient instance');
    }
  }

  create(policy: NormalizedRateLimitPolicy) {
    const { keyPrefix, storeClient, ...rest } = this.options;

    return new RateLimiterRedis({
      ...rest,
      storeClient,
      keyPrefix: keyPrefix ?? `nest-throttlekit:${policy.name}`,
      points: policy.points,
      duration: policy.duration,
      blockDuration: policy.blockDuration ?? 0
    });
  }
}
