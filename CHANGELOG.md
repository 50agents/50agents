# Changelog

## Unreleased: first public release

- 50agents is open source under Apache-2.0.
- Self-host: Docker image and `docker-compose.yml`, password sign-in (`AUTH_MODE=password`), a built-in 5-minute timer (`TIMER`), UTC as the default time zone.
- Sign-in through 36Blocks stays available with your own `BLOCK_REF`.
- Billing (plans and payments) is not part of the open-source core: Usage shows what was spent, and spending limits and the automatic-spend breaker still hold.
