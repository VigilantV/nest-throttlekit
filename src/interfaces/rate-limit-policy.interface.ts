import type { ExecutionContext } from '@nestjs/common';

export type RateLimitStrategy =
  | 'fixed-window'
  | 'sliding-window'
  | 'token-bucket'
  | 'rolling-window';

export type NormalizedRateLimitStrategy = Exclude<RateLimitStrategy, 'sliding-window'>;

export type RateLimitKeyGenerator = (context: ExecutionContext) => string | Promise<string>;

export interface RateLimitPolicy {
  /**
   * Friendly handle for the policy so decorators can reference it later.
   */
  name?: string;
  /**
   * How many points a client can spend inside the window.
   */
  points: number;
  /**
   * Window length in seconds.
   */
  duration: number;
  /**
   * How long to block a client (in seconds) once they blow past the limit.
   */
  blockDuration?: number;
  /**
   * Multiplier applied to each request (defaults to 1). Handy for heavy endpoints.
   */
  weight?: number;
  /**
   * Which limiting strategy powers this policy.
   */
  strategy?: RateLimitStrategy;
  /**
   * Drop in your own key resolver when IP isn’t enough.
   */
  keyGenerator?: RateLimitKeyGenerator;
  /**
   * Extra burst allowance for token-bucket style policies.
   */
  reservoir?: number;
  /**
   * How often (seconds) to refill that reservoir. Falls back to `duration`.
   */
  reservoirRefreshInterval?: number;
}

export interface NormalizedRateLimitPolicy extends RateLimitPolicy {
  name: string;
  weight: number;
  reservoir: number;
  strategy: NormalizedRateLimitStrategy;
}
