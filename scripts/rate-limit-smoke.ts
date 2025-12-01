/* eslint-disable no-console */

const BASE_URL = process.env.RATE_LIMIT_BASE_URL ?? 'http://localhost:3001';
const DDOS_TOTAL = Number(process.env.DDOS_REQUESTS ?? 2000);
const DDOS_CONCURRENCY = Number(process.env.DDOS_CONCURRENCY ?? 100);

type HeadersFactory = () => HeadersInit;

interface PumpOptions {
  path: string;
  count: number;
  label: string;
  headers?: HeadersFactory;
  description?: string;
}

interface PumpResult {
  label: string;
  total: number;
  blocked: number;
  statuses: Record<number, number>;
  samples: Array<{ status: number; retryAfter?: string }>;
  description?: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(path: string, headers?: HeadersInit) {
  const response = await fetch(`${BASE_URL}${path}`, { headers });
  const retryAfter = response.headers.get('retry-after') ?? undefined;
  // Drain the body so the connection can be reused.
  await response.text();
  return { status: response.status, retryAfter };
}

async function pumpSequential(options: PumpOptions): Promise<PumpResult> {
  const { label, path, count, headers, description } = options;
  const statuses: Record<number, number> = {};
  const samples: Array<{ status: number; retryAfter?: string }> = [];
  let blocked = 0;

  for (let i = 0; i < count; i++) {
    const hdrs = headers?.() ?? undefined;
    const res = await request(path, hdrs);
    statuses[res.status] = (statuses[res.status] ?? 0) + 1;
    if (samples.length < 5 || res.status >= 400) {
      samples.push(res);
    }
    if (res.status === 429) {
      blocked += 1;
    }
  }

  return { label, total: count, blocked, statuses, samples, description };
}

async function pumpBurst(
  path: string,
  total: number,
  concurrency: number
): Promise<PumpResult> {
  const label = `ddos burst (${total} req @ ${concurrency} concurrency)`;
  const statuses: Record<number, number> = {};
  const samples: Array<{ status: number; retryAfter?: string }> = [];
  let blocked = 0;
  let issued = 0;

  async function worker() {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const current = issued++;
      if (current >= total) {
        return;
      }
      const res = await request('/rolling');
      statuses[res.status] = (statuses[res.status] ?? 0) + 1;
      if (samples.length < 10 || res.status >= 400) {
        samples.push(res);
      }
      if (res.status === 429) {
        blocked += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
  return { label, total, blocked, statuses, samples };
}

function report(result: PumpResult, expectation?: string, passed?: boolean) {
  console.log(`\n[${result.label}]`);
  if (result.description) {
    console.log(`  ${result.description}`);
  }
  console.log(`  Total: ${result.total}`);
  console.log(`  Blocked (429): ${result.blocked}`);
  console.log(`  Status distribution: ${JSON.stringify(result.statuses)}`);
  if (result.samples.length > 0) {
    const samplePreview = result.samples
      .slice(0, 5)
      .map((s) => (s.retryAfter ? `${s.status} (Retry-After=${s.retryAfter})` : `${s.status}`))
      .join(', ');
    console.log(`  Sample responses: ${samplePreview}`);
  }
  if (expectation) {
    console.log(`  Expectation: ${expectation} -> ${passed ? 'PASSED' : 'FAILED'}`);
  }
}

async function main() {
  console.log(`Hitting rate-limit demo at ${BASE_URL}`);
  let failures = 0;

  const fixed = await pumpSequential({
    label: 'fixed-window default',
    path: '/',
    count: 25,
    description: 'Expect ~20 OK then 429s with Retry-After ~60s'
  });
  const fixedPass = fixed.blocked >= 5 && fixed.statuses[429] === fixed.blocked;
  report(fixed, '>=5 requests should be blocked after limit', fixedPass);
  if (!fixedPass) failures++;

  const rolling = await pumpSequential({
    label: 'rolling-window',
    path: '/rolling',
    count: 10,
    description: 'Expect 4+ blocks after the first 6 requests within 10s'
  });
  const rollingPass = rolling.blocked >= 4;
  report(rolling, '429s should appear after six rapid hits', rollingPass);
  if (!rollingPass) failures++;

  const bucket = await pumpSequential({
    label: 'token-bucket',
    path: '/bucket',
    count: 15,
    description: 'Expect steady rate of 5 req/s plus 3-reservoir burst'
  });
  const bucketPass = bucket.blocked >= 5 && (bucket.statuses[200] ?? 0) >= 8;
  report(bucket, 'Blocked responses should appear around request ~9', bucketPass);
  if (!bucketPass) failures++;

  const inline = await pumpSequential({
    label: 'inline fixed-window',
    path: '/inline',
    count: 6,
    description: 'Inline decorator should cap at 3 requests / 30s'
  });
  const inlinePass = inline.blocked === 3;
  report(inline, 'Exactly 3 requests should be blocked', inlinePass);
  if (!inlinePass) failures++;

  const keyedBlock = await pumpSequential({
    label: 'user-scoped (alpha key)',
    path: '/user',
    count: 25,
    headers: () => ({ 'x-api-key': 'alpha' }),
    description: 'First key should block after 20 requests'
  });
  const keyedBlockPass = keyedBlock.blocked >= 5;
  report(keyedBlock, 'Alpha key should hit the limit', keyedBlockPass);
  if (!keyedBlockPass) failures++;

  const keyedFresh = await pumpSequential({
    label: 'user-scoped (beta key)',
    path: '/user',
    count: 5,
    headers: () => ({ 'x-api-key': 'beta' }),
    description: 'Fresh key should have a clean bucket'
  });
  const keyedFreshPass = keyedFresh.blocked === 0;
  report(keyedFresh, 'Beta key should have zero blocked responses', keyedFreshPass);
  if (!keyedFreshPass) failures++;

  const skip = await pumpSequential({
    label: 'skip decorator',
    path: '/skip',
    count: 20,
    description: 'Skip route should never be throttled'
  });
  const skipPass = skip.blocked === 0 && (skip.statuses[200] ?? 0) === skip.total;
  report(skip, 'Skip route should remain unrestricted', skipPass);
  if (!skipPass) failures++;

  console.log('\nSimulating high-volume burst...');
  // Give rolling/token policies time to reset before the burst so we can observe both pass+block.
  await sleep(12000);
  const ddos = await pumpBurst('/rolling', DDOS_TOTAL, DDOS_CONCURRENCY);
  const ddosPass = ddos.blocked > 0 && (ddos.statuses[200] ?? 0) > 0;
  report(
    ddos,
    'Burst should produce a mix of 200 and 429 responses under load',
    ddosPass
  );
  if (!ddosPass) failures++;

  if (failures > 0) {
    console.error(`\nCompleted with ${failures} failing scenario(s).`);
    process.exit(1);
  }

  console.log('\nAll rate-limit scenarios passed ✅');
}

main().catch((error) => {
  console.error('Smoke test failed:', error);
  process.exit(1);
});

