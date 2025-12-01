import type { RateLimitStore, RateLimitStoreFactory } from '../interfaces';
import { InMemoryRateLimitStore } from './in-memory.store';
import { RedisRateLimitStore, type RedisRateLimitStoreOptions } from './redis.store';

export class RateLimitStoreRegistry {
  private readonly factories = new Map<string, RateLimitStoreFactory<unknown>>();

  register<TOptions = unknown>(name: string, factory: RateLimitStoreFactory<TOptions>) {
    this.factories.set(name, factory as RateLimitStoreFactory<unknown>);
  }

  create<TOptions = unknown>(name: string, options?: TOptions): RateLimitStore {
    const factory = this.factories.get(name);
    if (!factory) {
      throw new Error(`Rate limit store "${name}" is not registered`);
    }
    return (factory as RateLimitStoreFactory<TOptions>)(options);
  }

  has(name: string) {
    return this.factories.has(name);
  }

  list() {
    return [...this.factories.keys()];
  }
}

export const rateLimitStoreRegistry = new RateLimitStoreRegistry();

export const registerRateLimitStore = <TOptions = unknown>(
  name: string,
  factory: RateLimitStoreFactory<TOptions>
) => {
  rateLimitStoreRegistry.register(name, factory);
};

registerRateLimitStore('memory', () => new InMemoryRateLimitStore());
registerRateLimitStore<RedisRateLimitStoreOptions>('redis', (options) => {
  if (!options) {
    throw new Error('Redis store requires configuration options');
  }

  return new RedisRateLimitStore(options);
});
