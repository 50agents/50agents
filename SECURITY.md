# Security

## Report a problem privately

Please do **not** open a public issue for a security problem. Use GitHub's private reporting: the repo's **Security** tab, then **Report a vulnerability**. Say what you found, how to reproduce it, and what it lets someone do.

We reply within 3 working days, and tell you when a fix ships. We are glad to credit you in the release notes.

## In scope

- This repo's code: sign-in (password and 36Blocks), workspaces and roles, the `/hooks` and `/open` routes, file links, the Docker image.
- Anything that lets one workspace read or change another's data, or lets a signed-out person in.

## Out of scope

- viaSocket itself: report those to viaSocket.
- A self-hosted copy run without sign-in on a public address (the server refuses to start that way; do not override it).
- Missing headers or rate limits with no shown impact.

## Running your own copy safely

- Keep `AUTH_MODE` on `password` or `36blocks` on any server.
- Use https for `PUBLIC_URL`, so sign-in cookies are secure. Behind your own proxy, set `TRUST_PROXY=1`; without one, leave it unset.
- Never commit `.env` or the `data/` folder. `VIASOCKET_EMBED_SECRET` signs every call: treat it as a password.
