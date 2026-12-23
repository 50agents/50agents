# Changelog

## Unreleased

## 0.1.0 (2026-12-22): first public release

- 50agents is open source under Apache-2.0.
- Self-host: a ready-made Docker image at `ghcr.io/50agents/50agents` (amd64 and arm64), `docker-compose.yml`, password sign-in (`AUTH_MODE=password`), a built-in 5-minute timer (`TIMER`), UTC as the default time zone.
- Sign-in through 36Blocks stays available with your own `BLOCK_REF`.
- Billing (plans and payments) is not part of the open-source core: Usage shows what was spent, and spending limits and the automatic-spend breaker still hold.
- Needs a viaSocket account: the AI models, app connections and automation runs are viaSocket's hosted service; the app and its data run on your server.
