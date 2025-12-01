import { Controller, Get } from '@nestjs/common';
import { RateLimit, RateLimitKey, SkipRateLimit } from 'nest-throttlekit';

@Controller()
export class AppController {
  @Get()
  landing() {
    return { message: 'fixed window default' };
  }

  @Get('rolling')
  @RateLimit({ policy: 'rolling-rapid' })
  rolling() {
    return { message: 'rolling window policy' };
  }

  @Get('bucket')
  @RateLimit({ policy: 'token-burst' })
  bucket() {
    return { message: 'token bucket policy' };
  }

  @Get('inline')
  @RateLimit({ points: 3, duration: 30, strategy: 'fixed-window' })
  inline() {
    return { message: 'inline override' };
  }

  @Get('user')
  @RateLimitKey((ctx) => {
    const request = ctx.switchToHttp().getRequest();
    return request.headers['x-api-key'] ?? 'anonymous';
  })
  userScoped() {
    return { message: 'user scoped fixed window' };
  }

  @Get('skip')
  @SkipRateLimit()
  skip() {
    return { message: 'skip' };
  }
}
