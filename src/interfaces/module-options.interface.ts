import type {
  InjectionToken,
  ModuleMetadata,
  OptionalFactoryDependency,
  Provider,
  Type
} from '@nestjs/common';
import type { RateLimitPolicy } from './rate-limit-policy.interface';
import type { RateLimiterConsumeResult } from './rate-limit-result.interface';
import type { RateLimitStore, RateLimitStoreConfig } from './rate-limit-store.interface';

export interface RateLimiterModuleOptions {
  /**
   * The catch-all policy used whenever a route doesn’t ask for something specific.
   */
  defaultPolicy: RateLimitPolicy;
  /**
   * Extra named policies you can point to from controllers or other modules.
   */
  policies?: RateLimitPolicy[];
  /**
   * Where state lives. Leave empty for the in-memory store or provide a config/instance.
   */
  store?: RateLimitStore | RateLimitStoreConfig;
  /**
   * Optional hooks for logging, metrics, or custom side effects.
   */
  events?: RateLimiterEvents;
}

export interface RateLimiterOptionsFactory {
  createRateLimiterOptions(): Promise<RateLimiterModuleOptions> | RateLimiterModuleOptions;
}

export interface RateLimiterModuleAsyncOptions extends Pick<ModuleMetadata, 'imports'> {
  useExisting?: Type<RateLimiterOptionsFactory>;
  useClass?: Type<RateLimiterOptionsFactory>;
  useFactory?: (...args: unknown[]) => Promise<RateLimiterModuleOptions> | RateLimiterModuleOptions;
  inject?: Array<InjectionToken | OptionalFactoryDependency>;
  extraProviders?: Provider[];
}

export interface RateLimiterEvents {
  onConsume?(result: RateLimiterConsumeResult): void | Promise<void>;
  onBlock?(result: RateLimiterConsumeResult): void | Promise<void>;
}
