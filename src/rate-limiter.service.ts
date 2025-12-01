import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type {
  NormalizedRateLimitPolicy,
  RateLimitPolicy,
  RateLimiterModuleOptions
} from './interfaces';
import { RATE_LIMITER_OPTIONS } from './tokens';
import { RateLimiterEngine } from './engine';
import type { RateLimiterConsumeResult } from './interfaces';

@Injectable()
export class RateLimiterService implements OnModuleInit {
  private readonly engine: RateLimiterEngine;
  private defaultPolicyName = 'default';

  constructor(
    @Inject(RATE_LIMITER_OPTIONS) private readonly moduleOptions: RateLimiterModuleOptions
  ) {
    this.engine = new RateLimiterEngine(this.moduleOptions.store);
  }

  onModuleInit() {
    const defaultPolicy = this.engine.registerPolicy(
      this.moduleOptions.defaultPolicy,
      this.moduleOptions.defaultPolicy.name ?? 'default'
    );
    this.defaultPolicyName = defaultPolicy.name;

    for (const policy of this.moduleOptions.policies ?? []) {
      this.engine.registerPolicy(policy);
    }
  }

  registerPolicy(policy: RateLimitPolicy): NormalizedRateLimitPolicy {
    return this.engine.registerPolicy(policy);
  }

  async consume(
    key: string,
    policyName = 'default',
    weight = 1
  ): Promise<RateLimiterConsumeResult> {
    const result = await this.engine.consume(policyName, key, weight);
    await this.emitEvents(result);
    return result;
  }

  hasPolicy(name: string) {
    return this.engine.hasPolicy(name);
  }

  getPolicy(name: string): NormalizedRateLimitPolicy | undefined {
    return this.engine.getPolicy(name);
  }

  getDefaultPolicyName() {
    return this.defaultPolicyName;
  }

  getDefaultPolicy(): NormalizedRateLimitPolicy | undefined {
    return this.engine.getPolicy(this.defaultPolicyName);
  }

  private async emitEvents(result: RateLimiterConsumeResult) {
    const events = this.moduleOptions.events;
    if (!events) {
      return;
    }

    await events.onConsume?.(result);

    if (result.blocked) {
      await events.onBlock?.(result);
    }
  }
}
