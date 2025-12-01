import type { RateLimiterAbstract } from 'rate-limiter-flexible';
import type { NormalizedRateLimitPolicy } from './rate-limit-policy.interface';

export interface RateLimitStore {
  readonly name: string;
  create(policy: NormalizedRateLimitPolicy): RateLimiterAbstract;
}

export interface RateLimitStoreConfig<TOptions = Record<string, unknown>> {
  type: string;
  options?: TOptions;
}

export type RateLimitStoreInput = RateLimitStore | RateLimitStoreConfig;

export interface RateLimitStoreFactory<TOptions = unknown> {
  (options?: TOptions): RateLimitStore;
}

export const isRateLimitStoreConfig = (
  value: RateLimitStoreInput
): value is RateLimitStoreConfig => {
  return typeof (value as RateLimitStoreConfig).type === 'string';
};
