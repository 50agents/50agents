# Contributing to 50agents

Thanks for helping. 50agents is an AI crew for a business, built on [viaSocket](https://viasocket.com/?utm_source=50agents&utm_medium=oss) (2,700+ apps). Small, focused pull requests are the easiest to review and merge.

## Before you start

- Look for an open issue, or open one to say what you plan to change. Issues labelled `good first issue` are a good place to begin.
- Want to take an issue? Comment on it first (for example "I'd like to work on this") and wait until a maintainer assigns it to you. One person per issue, so two people never do the same work. If an assigned issue has no update for two weeks, it may go to someone else.
- A small fix (a typo, a doc line, a clear bug) can go straight to a pull request without an issue.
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

1. Fork the repo, then make a branch of your own for the change. Never work on `main`, in your fork or here:

   ```bash
   git clone https://github.com/<you>/50agents.git
   cd 50agents
   git remote add upstream https://github.com/50agents/50agents.git
   git checkout -b fix/short-name        # or feature/short-name, docs/short-name
   ```

2. Commit on that branch and push the branch to your fork:

   ```bash
   git push -u origin fix/short-name
   ```

3. Open a pull request from that branch into `50agents/50agents` `main`. Nobody pushes to `main` directly: every change comes in as a branch through a pull request, and a maintainer merges it after the checks pass and a review.
4. Before you open it, bring your branch up to date: `git fetch upstream && git merge upstream/main`.
5. Keep to one feature or one fix per pull request (one branch per pull request).
6. Features live in `src/features/<feature>/` and talk to each other only through the contracts in [CLAUDE.md](CLAUDE.md). Never reach into another feature's tables or files.
7. Changes to shared files (`src/App.tsx`, `src/server/*`, `src/lib/*`, `src/components/ui/*`, `package.json`) need a maintainer's yes in the issue first.
8. A database change adds a new migration; never edit one that shipped.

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
