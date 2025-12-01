import { RateLimiterMemory } from 'rate-limiter-flexible';
import type { NormalizedRateLimitPolicy, RateLimitStore } from '../interfaces';

export class InMemoryRateLimitStore implements RateLimitStore {
  readonly name = 'memory';

  create(policy: NormalizedRateLimitPolicy) {
    return new RateLimiterMemory({
      points: policy.points,
      duration: policy.duration,
      blockDuration: policy.blockDuration ?? 0
    });
  }
}
