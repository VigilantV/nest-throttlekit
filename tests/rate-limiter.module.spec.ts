import { Test } from '@nestjs/testing';
import { RateLimiterModule, RateLimiterService } from '../src';

describe('RateLimiterModule', () => {
  it('bootstraps with synchronous options', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        RateLimiterModule.forRoot({
          defaultPolicy: { points: 10, duration: 1 }
        })
      ]
    }).compile();

    expect(moduleRef).toBeDefined();
  });

  it('bootstraps with async factory', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        RateLimiterModule.forRootAsync({
          useFactory: async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
            return {
              defaultPolicy: { points: 5, duration: 60 }
            };
          }
        })
      ]
    }).compile();

    expect(moduleRef).toBeDefined();
  });

  it('exposes the RateLimiterService consume API', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        RateLimiterModule.forRoot({
          defaultPolicy: { points: 1, duration: 60 }
        })
      ]
    }).compile();

    await moduleRef.init();

    const service = moduleRef.get(RateLimiterService);

    const first = await service.consume('client');
    const second = await service.consume('client');

    expect(first.blocked).toBe(false);
    expect(second.blocked).toBe(true);
  });

  it('emits event hooks', async () => {
    const consumeSpy = jest.fn();
    const blockSpy = jest.fn();
    const moduleRef = await Test.createTestingModule({
      imports: [
        RateLimiterModule.forRoot({
          defaultPolicy: { points: 1, duration: 60 },
          events: {
            onConsume: consumeSpy,
            onBlock: blockSpy
          }
        })
      ]
    }).compile();

    await moduleRef.init();

    const service = moduleRef.get(RateLimiterService);

    await service.consume('client');
    await service.consume('client');

    expect(consumeSpy).toHaveBeenCalledTimes(2);
    expect(blockSpy).toHaveBeenCalledTimes(1);
  });
});
