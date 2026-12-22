# Contributing to 50agents

Thanks for helping. 50agents is an AI crew for a business, built on [viaSocket](https://viasocket.com/?utm_source=50agents&utm_medium=oss) (2,700+ apps). Small, focused pull requests are the easiest to review and merge.

## Before you start

- Look for an open issue, or open one to say what you plan to change. Issues labelled `good first issue` are a good place to begin.
- New ready-made agents and apps (templates) are always welcome: see "Add a template" below.

## Set up

You need Node 24 or newer and a free viaSocket account (see [docs/self-hosting.md](docs/self-hosting.md) for the three keys).

```bash
npm install                # also turns on the commit hook
cp .env.example .env       # fill in the viaSocket keys
npm run dev                # screens on http://localhost:5301
```

A local run needs no sign-in and listens on this computer only. Tests never need real keys.

## Make the change

1. Fork the repo and branch from `main`.
2. Keep to one feature or one fix per pull request.
3. Features live in `src/features/<feature>/` and talk to each other only through the contracts in [CLAUDE.md](CLAUDE.md). Never reach into another feature's tables or files.
4. Changes to shared files (`src/App.tsx`, `src/server/*`, `src/lib/*`, `src/components/ui/*`, `package.json`) need a maintainer's yes in the issue first.
5. A database change adds a new migration; never edit one that shipped.

## The three checks

All three must be clean before you open the pull request. CI runs them again.

```bash
npm run typecheck
npm test
npx -y viasocket-apps check src      # must read 0 FAIL
```

## Keep the notes true

Every feature folder has a `CLAUDE.md` with its notes. The commit hook (`.githooks/pre-commit`):

- regenerates `CODEMAP.md` (never edit it by hand);
- checks that every feature's `CLAUDE.md` has its sections;
- refuses a screen file that imports server code;
- refuses a commit that changes a feature's code without its `CLAUDE.md`. If nothing the notes say has changed, commit with `DOCS_OK=1 git commit ...` and say why in the message.

If the hook is off: `git config core.hooksPath .githooks`.

## Add a template

Templates are ready-made agents and apps in `src/features/templates/`. A good template names the apps it uses, says in one line what it does for a business, and asks first before anything that sends, spends or changes access.

## Writing on screen

- viaSocket is written with a lowercase v.
- The integration count is 2,700+.
- Say "AI agent" or "browser agent". The main AI is Captain on screen (`chief` in code).
- Plain, short words: no "workflow", "trigger", "token", "embed" or "LLM" on screen. No em dashes.

## Pull requests

- Say what changed, why, and how you checked it (and what you could not check, such as a viaSocket round trip that only works on a public URL).
- Screens: add a screenshot at 375px and 1280px wide.
- A maintainer reviews it. Merged changes reach the hosted 50agents Cloud after its own checks.

By contributing you agree that your contribution is licensed under the [Apache License 2.0](LICENSE).
