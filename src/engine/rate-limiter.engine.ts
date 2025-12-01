import {
  BurstyRateLimiter,
  RateLimiterAbstract,
  RateLimiterMemory,
  RateLimiterRes
} from 'rate-limiter-flexible';
import type {
  RateLimiterConsumeResult,
  RateLimitPolicy,
  RateLimitStore,
  RateLimitStoreConfig,
  NormalizedRateLimitPolicy,
  NormalizedRateLimitStrategy,
  RateLimitStrategy
} from '../interfaces';
import { isRateLimitStoreConfig } from '../interfaces';
import { InMemoryRateLimitStore, rateLimitStoreRegistry } from '../stores';

export class RateLimiterEngine {
  private readonly store: RateLimitStore;
  private readonly policies = new Map<string, NormalizedRateLimitPolicy>();
  private readonly limiters = new Map<string, LimiterExecutor>();

  constructor(store?: RateLimitStore | RateLimitStoreConfig) {
    this.store = this.resolveStore(store);
  }

  registerPolicy(policy: RateLimitPolicy, fallbackName?: string): NormalizedRateLimitPolicy {
    const normalized = this.normalizePolicy(policy, fallbackName);

    if (this.policies.has(normalized.name)) {
      throw new Error(`Policy "${normalized.name}" is already registered`);
    }

    this.policies.set(normalized.name, normalized);
    this.limiters.set(normalized.name, this.createLimiter(normalized));

    return normalized;
  }

  hasPolicy(name: string) {
    return this.policies.has(name);
  }

  getPolicy(name: string) {
    return this.policies.get(name);
  }

  async consume(policyName: string, key: string, weight = 1): Promise<RateLimiterConsumeResult> {
    const policy = this.policies.get(policyName);

    if (!policy) {
      throw new Error(`Unknown rate limit policy "${policyName}"`);
    }

    const limiter = this.limiters.get(policy.name);

    if (!limiter) {
      throw new Error(`Limiter instance missing for policy "${policyName}"`);
    }

    const pointsToConsume = weight * policy.weight;

    try {
      const response = await limiter.consume(key, pointsToConsume);
      return this.toConsumeResult(policy, response, false);
    } catch (error) {
      if (this.isRateLimiterRes(error)) {
        return this.toConsumeResult(policy, error, true);
      }

      throw error;
    }
  }

  private toConsumeResult(
    policy: NormalizedRateLimitPolicy,
    res: RateLimiterRes,
    blocked: boolean
  ): RateLimiterConsumeResult {
    return {
      policy,
      blocked,
      remainingPoints: res.remainingPoints,
      consumedPoints: res.consumedPoints,
      msBeforeNext: res.msBeforeNext,
      retryAfterSeconds: Math.ceil(res.msBeforeNext / 1000),
      limiterRes: res
    };
  }

  private normalizePolicy(
    policy: RateLimitPolicy,
    fallbackName?: string
  ): NormalizedRateLimitPolicy {
    const name = policy.name ?? fallbackName;

    if (!name) {
      throw new Error('Policies must define a name or receive a fallback');
    }

    if (policy.points <= 0 || policy.duration <= 0) {
      throw new Error(`Policy "${name}" points and duration must be positive numbers`);
    }

    return {
      ...policy,
      name,
      strategy: this.normalizeStrategy(policy.strategy),
      weight: policy.weight ?? 1,
      reservoir: policy.reservoir ?? 0
    };
  }

  private createLimiter(policy: NormalizedRateLimitPolicy): LimiterExecutor {
    switch (policy.strategy) {
      case 'rolling-window':
        return new RollingWindowLimiter(policy);
      case 'token-bucket':
        return this.createTokenBucketLimiter(policy);
      case 'fixed-window':
        return this.createFixedWindowLimiter(policy);
      default:
        throw new Error(`Unsupported rate limit strategy "${String(policy.strategy)}"`);
    }
  }

  private isRateLimiterRes(payload: unknown): payload is RateLimiterRes {
    return Boolean(
      payload &&
      typeof payload === 'object' &&
      'msBeforeNext' in payload &&
      'remainingPoints' in payload &&
      'consumedPoints' in payload
    );
  }

  private resolveStore(store?: RateLimitStore | RateLimitStoreConfig): RateLimitStore {
    if (!store) {
      return new InMemoryRateLimitStore();
    }

    if (isRateLimitStoreConfig(store)) {
      return rateLimitStoreRegistry.create(store.type, store.options);
    }

    return store;
  }

  private createFixedWindowLimiter(policy: NormalizedRateLimitPolicy) {
    return this.store.create(policy);
  }

  private createTokenBucketLimiter(policy: NormalizedRateLimitPolicy) {
    const steadyLimiter = this.createFixedWindowLimiter(policy);
    const reservoirLimiter = this.createReservoirLimiter(policy);

    if (!reservoirLimiter) {
      return steadyLimiter;
    }

    return new BurstyRateLimiter(steadyLimiter, reservoirLimiter);
  }

  private createReservoirLimiter(policy: NormalizedRateLimitPolicy) {
    if (policy.reservoir <= 0) {
      return undefined;
    }

    return new RateLimiterMemory({
      points: policy.reservoir,
      duration: policy.reservoirRefreshInterval ?? policy.duration
    });
  }

  private normalizeStrategy(strategy?: RateLimitStrategy): NormalizedRateLimitStrategy {
    if (!strategy || strategy === 'fixed-window') {
      return 'fixed-window';
    }

    if (strategy === 'rolling-window' || strategy === 'sliding-window') {
      return 'rolling-window';
    }

    if (strategy === 'token-bucket') {
      return 'token-bucket';
    }

    const strategyName = String(strategy);
    throw new Error(`Unknown rate limit strategy "${strategyName}"`);
  }
}

type LimiterExecutor = Pick<RateLimiterAbstract, 'consume'>;

class RollingWindowLimiter implements LimiterExecutor {
  private readonly durationMs: number;
  private readonly buckets = new Map<string, RollingWindowBucket>();

  constructor(private readonly policy: NormalizedRateLimitPolicy) {
    this.durationMs = policy.duration * 1000;
  }

  consume(key: string, pointsToConsume = 1): Promise<RateLimiterRes> {
    const now = Date.now();
    const bucket = this.getBucket(key);
    this.purge(now, bucket);

    if (bucket.total + pointsToConsume > this.policy.points) {
      const msBeforeNext = this.calculateMsBeforeNext(now, bucket);
      const remainingPoints = Math.max(this.policy.points - bucket.total, 0);
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      return Promise.reject(new RateLimiterRes(remainingPoints, msBeforeNext, bucket.total, false));
    }

    const isFirstInDuration = bucket.total === 0;
    bucket.entries.push({ timestamp: now, points: pointsToConsume });
    bucket.total += pointsToConsume;

    const remainingPoints = Math.max(this.policy.points - bucket.total, 0);
    const msBeforeNext = this.calculateMsBeforeNext(now, bucket);

    return Promise.resolve(
      new RateLimiterRes(remainingPoints, msBeforeNext, pointsToConsume, isFirstInDuration)
    );
  }

  private getBucket(key: string) {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { entries: [], total: 0 };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  private purge(now: number, bucket: RollingWindowBucket) {
    while (bucket.entries.length > 0 && now - bucket.entries[0].timestamp >= this.durationMs) {
      bucket.total -= bucket.entries[0].points;
      bucket.entries.shift();
    }
  }

  private calculateMsBeforeNext(now: number, bucket: RollingWindowBucket) {
    if (bucket.entries.length === 0) {
      return 0;
    }

    const oldest = bucket.entries[0];
    return Math.max(this.durationMs - (now - oldest.timestamp), 0);
  }
}

interface RollingWindowEntry {
  timestamp: number;
  points: number;
}

interface RollingWindowBucket {
  entries: RollingWindowEntry[];
  total: number;
}
