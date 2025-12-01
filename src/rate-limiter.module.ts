import { DynamicModule, Global, Module, Provider, Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  RateLimiterModuleAsyncOptions,
  RateLimiterModuleOptions,
  RateLimiterOptionsFactory
} from './interfaces';
import { RateLimiterService } from './rate-limiter.service';
import { RateLimiterGuard } from './guards';
import { RateLimitHeadersInterceptor } from './interceptors';
import { RATE_LIMITER_OPTIONS } from './tokens';

@Global()
@Module({})
export class RateLimiterModule {
  static forRoot(options: RateLimiterModuleOptions): DynamicModule {
    return {
      module: RateLimiterModule,
      global: true,
      providers: [
        {
          provide: RATE_LIMITER_OPTIONS,
          useValue: options
        },
        Reflector,
        RateLimiterService,
        RateLimiterGuard,
        RateLimitHeadersInterceptor
      ],
      exports: [RateLimiterService, RateLimiterGuard, RateLimitHeadersInterceptor]
    };
  }

  static forRootAsync(options: RateLimiterModuleAsyncOptions): DynamicModule {
    return {
      module: RateLimiterModule,
      global: true,
      imports: options.imports ?? [],
      providers: [
        ...this.createAsyncProviders(options),
        Reflector,
        RateLimiterService,
        RateLimiterGuard,
        RateLimitHeadersInterceptor
      ],
      exports: [RateLimiterService, RateLimiterGuard, RateLimitHeadersInterceptor]
    };
  }

  private static createAsyncProviders(options: RateLimiterModuleAsyncOptions): Provider[] {
    if (options.useExisting || options.useFactory) {
      return [this.createAsyncOptionsProvider(options), ...(options.extraProviders ?? [])];
    }

    const useClass = options.useClass;

    if (!useClass) {
      throw new Error(
        'RateLimiterModuleAsyncOptions requires useClass when useFactory/useExisting absent'
      );
    }

    return [this.createAsyncOptionsProvider(options), useClass, ...(options.extraProviders ?? [])];
  }

  private static createAsyncOptionsProvider(options: RateLimiterModuleAsyncOptions): Provider {
    if (options.useFactory) {
      return {
        provide: RATE_LIMITER_OPTIONS,
        useFactory: options.useFactory,
        inject: options.inject ?? []
      };
    }

    const inject = [(options.useExisting ?? options.useClass) as Type<RateLimiterOptionsFactory>];

    return {
      provide: RATE_LIMITER_OPTIONS,
      useFactory: async (factory: RateLimiterOptionsFactory) => factory.createRateLimiterOptions(),
      inject
    };
  }
}
