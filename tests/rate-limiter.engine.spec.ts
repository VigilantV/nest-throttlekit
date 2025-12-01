import Redis from 'ioredis-mock';
import { RateLimiterEngine } from '../src/engine';
import { InMemoryRateLimitStore, registerRateLimitStore } from '../src/stores';

describe('RateLimiterEngine', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('blocks when a policy limit is exceeded', async () => {
    const engine = new RateLimiterEngine();
    engine.registerPolicy({ name: 'strict', points: 2, duration: 60 });

    const first = await engine.consume('strict', 'user-1');
    const second = await engine.consume('strict', 'user-1');
    const third = await engine.consume('strict', 'user-1');

    expect(first.blocked).toBe(false);
    expect(second.remainingPoints).toBe(0);
    expect(third.blocked).toBe(true);
    expect(third.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('supports rolling window policies', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2024-01-01T00:00:00.000Z'));
    const engine = new RateLimiterEngine();
    engine.registerPolicy({
      name: 'rolling',
      points: 2,
      duration: 10,
      strategy: 'rolling-window'
    });

    const first = await engine.consume('rolling', 'user');
    const second = await engine.consume('rolling', 'user');
    const blocked = await engine.consume('rolling', 'user');

    expect(first.blocked).toBe(false);
    expect(second.blocked).toBe(false);
    expect(blocked.blocked).toBe(true);

    await jest.advanceTimersByTimeAsync(10000);
    const afterWindow = await engine.consume('rolling', 'user');
    expect(afterWindow.blocked).toBe(false);
  });

  it('allows burst traffic via reservoirs', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2024-01-01T00:00:00.000Z'));
    const engine = new RateLimiterEngine();
    engine.registerPolicy({
      name: 'bucket',
      points: 1,
      duration: 60,
      strategy: 'token-bucket',
      reservoir: 2,
      reservoirRefreshInterval: 60
    });

    const first = await engine.consume('bucket', 'user');
    const second = await engine.consume('bucket', 'user');
    const third = await engine.consume('bucket', 'user');
    const fourth = await engine.consume('bucket', 'user');

    expect(first.blocked).toBe(false);
    expect(second.blocked).toBe(false);
    expect(third.blocked).toBe(false);
    expect(fourth.blocked).toBe(true);

    await jest.advanceTimersByTimeAsync(60000);
    const afterRefill = await engine.consume('bucket', 'user');
    expect(afterRefill.blocked).toBe(false);
  });
  it('instantiates limiters via registered store configs', async () => {
    let createCount = 0;
    registerRateLimitStore('test-memory', () => {
      createCount += 1;
      return new InMemoryRateLimitStore();
    });

    const engine = new RateLimiterEngine({ type: 'test-memory' });
    engine.registerPolicy({ name: 'config-policy', points: 1, duration: 60 });

    await engine.consume('config-policy', 'key');

    expect(createCount).toBe(1);
  });

  it('supports the redis store driver', async () => {
    const redis = new Redis();
    const engine = new RateLimiterEngine({
      type: 'redis',
      options: {
        storeClient: redis,
        keyPrefix: 'test-redis'
      }
    });

    engine.registerPolicy({ name: 'redis-policy', points: 1, duration: 60 });

    const first = await engine.consume('redis-policy', 'user-1');
    const second = await engine.consume('redis-policy', 'user-1');

    expect(first.blocked).toBe(false);
    expect(second.blocked).toBe(true);

    await redis.quit();
  });
});
