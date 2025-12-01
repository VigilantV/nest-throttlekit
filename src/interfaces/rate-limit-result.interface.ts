import type { RateLimiterRes } from 'rate-limiter-flexible';
import type { NormalizedRateLimitPolicy } from './rate-limit-policy.interface';

export interface RateLimiterConsumeResult {
  policy: NormalizedRateLimitPolicy;
  blocked: boolean;
  remainingPoints: number;
  consumedPoints: number;
  msBeforeNext: number;
  retryAfterSeconds: number;
  limiterRes: RateLimiterRes;
}
