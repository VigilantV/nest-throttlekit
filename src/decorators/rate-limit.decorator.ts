import { SetMetadata } from '@nestjs/common';
import type { RateLimitKeyGenerator, RateLimitPolicy } from '../interfaces';
import {
  RATE_LIMIT_KEY_METADATA,
  RATE_LIMIT_METADATA,
  RATE_LIMIT_SKIP_METADATA
} from '../constants';

export interface RateLimitDecoratorOptions extends Partial<RateLimitPolicy> {
  /**
   * Point to a policy you registered on the module (instead of defining an inline one).
   */
  policy?: string;
}

export const RateLimit = (options: RateLimitDecoratorOptions = {}) =>
  SetMetadata(RATE_LIMIT_METADATA, options);

export const SkipRateLimit = () => SetMetadata(RATE_LIMIT_SKIP_METADATA, true);

export const RateLimitKey = (generator: RateLimitKeyGenerator) =>
  SetMetadata(RATE_LIMIT_KEY_METADATA, generator);
