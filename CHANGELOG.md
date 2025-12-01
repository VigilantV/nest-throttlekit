# Nest Throttlekit – Changelog

Keeping track of what shipped and when.

## [0.1.0] - 2025-11-30

### Added
- Store registry with memory + Redis drivers and a hook for custom ones.
- Rolling-window strategy, token-bucket reservoirs, and the response-header helpers.
- `RateLimitHeadersInterceptor`, event hooks, docs, CI, and a sample Nest app.

### Fixed
- Beefed up tests around guard metadata merging, strategy handling, and store config wiring.

### Notes
- First public preview. Expect a few sharp edges before 1.0.

