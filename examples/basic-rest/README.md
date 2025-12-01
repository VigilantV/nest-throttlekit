# Basic REST Example

A tiny Nest HTTP API that shows the package in action:

- Fixed-window defaults for quick local testing, with optional Redis backing (`REDIS_URL`) to mimic shared stores.
- Rolling-window and token-bucket policies wired to dedicated routes (token bucket now allows only a small 3-request burst).
- Inline decorators (`@RateLimit`, `@SkipRateLimit`) and custom key generation.
- Automatic `X-RateLimit-*` / `Retry-After` headers via `RateLimitHeadersInterceptor`.

## Getting started

```bash
cd examples/basic-rest
npm install
npm start
```

Send sample traffic with the bundled `requests.http` file or curl:

```bash
# fixed window (default)
curl http://localhost:3001/
# rolling window policy
curl http://localhost:3001/rolling
# token bucket policy
curl http://localhost:3001/bucket
# key-scoped route
curl -H "x-api-key: demo" http://localhost:3001/user
```

Set `REDIS_URL=redis://localhost:6379` (and optionally `RATE_LIMIT_PREFIX=my-lab`) before `npm start` to exercise the Redis driver. Add `RATE_LIMIT_LOG=true` if you want console logs for each consume/block event.

See `requests.http` for a full list of sample calls.

## Automated smoke script

From the workspace root:

```bash
# in one terminal
cd examples/basic-rest
npm start

# in another terminal
cd ../..
npm run smoke:example
```

Environment variables you can tweak:

- `RATE_LIMIT_BASE_URL` – override the server URL (default `http://localhost:3001`).
- `DDOS_REQUESTS` / `DDOS_CONCURRENCY` – control how aggressive the burst test is (defaults: 2 000 requests @ 100 concurrency).

The script exercises every route, verifies 429s, per-key limits, skip routes, and simulates a DDoS-style burst.

The example depends on the local workspace via `nest-throttlekit: "file:../.."`, so any changes you make to the library show up as soon as you restart the sample app. If you want to pin it to the published package instead, swap that line for `"nest-throttlekit": "^0.1.0"`.

Need a deeper walk-through? The main README links to [docs/recipes.md](https://github.com/VigilantV/nest-throttlekit/blob/main/docs/recipes.md), which mirror the scenarios covered by this example and the smoke script.

