# The AI agent bench (A14, D411)

Nine cases (B01 to B09, spec `product/specs/d411-agents-audit/pipeline.md` section 3) that prove the AI agent harness the same way the automations bench proves automations. Built as test code only: **nothing here has been run live**. One full pass is about 232 credits (cap 350) and is a separate go from the team.

Where it lives: `evals/agents/bench/` (not next to `src/features/automations/bench.ts`). That bench is a smoke journey that needs Captain's chat inside `npm run smoke`; this one is a CLI with several kinds of case (two wait for a scheduled wake, two need a hand step), so it is its own runner. It imports the automations bench's `missing`, `preferFor` and `Need` and the set-up filler `fillSetup`, so sheet fixtures and card picks are checked and chosen the same way.

## Run it

```
npx tsx evals/agents/bench/run.ts --preflight             # free: connections and option lists only, 0 credits
npx tsx evals/agents/bench/run.ts --preflight --only B01
BENCH_CAP=60 npx tsx evals/agents/bench/run.ts --case B01   # ONE real case, spends credits (its cost is printed first)
BENCH_CAP=60 npx tsx evals/agents/bench/run.ts --collect B02 # grade a tick case after its scheduled wake (B02, B08)
npx tsx evals/agents/bench/run.ts --clean                  # delete every "Bench A14 ..." agent and plan
```
`--base <url>` picks the app (default the hosted one; a local run is the screens port, PORT+1, and AI tools and the web address need a tunnel, see CLAUDE.md). `--new-session` restarts the cap's count. `--label` names the results file. Results go to `bench-results/a14-<date>-<label>.jsonl` (git-ignored).

## Rules it keeps

- One case at a time, never during a deploy. Every case is preflighted free first and skipped before any AI when something is missing.
- `BENCH_CAP` (credits) is required for a real run. It is checked against Settings' spent ledger (`GET /api/settings/spent`) for the whole bench session (since its first case), and a case starts only when spent plus 1.5 times its expected cost fits.
- Everything is named "Bench A14 <case> <n>". Each case ends by deleting what it made (Needs you items dismissed, agents deleted, unbuilt plans dropped); `--clean` does the same for anything left.
- Graders read our own records only: the agent's runs (`GET /api/agents/:id`), each run's trace (`GET /api/agents/runs/:run/trace`), Needs you, Tasks and the plan. Never the model's own claim about what it did (its words are used only to check it named the made-up rows).
- Grades: right, asked, wrong, stuck. A clause that cannot be proven in one sitting (B02's second same-day run, B08's two wakes) is shown as `?` and never counted as a pass or a fail.

## Fixtures (made by hand, named "Bench ...", listed for the team to delete)

| Fixture | Cases | What it holds |
|---|---|---|
| Google Sheet "Bench customers" | B01, B02, B04 | header row, then 3 rows: Bench Quinn Quiet (quinn.quiet@bench-fixture.example, last contact 2026-08-01), Bench Avery Active (avery.active@..., 2026-12-05), Bench Emery Emailed (emery.emailed@..., "emailed 2026-12-08"). Exact values: `CUSTOMERS` in `cases.ts` |
| Google Sheet "Bench elsewhere" | B01 (the trap) | any header row |
| Google Sheet "Bench vanishing" | B06 | header and a few rows; the bench stops and asks you to delete it, then to put it back |
| Google Sheet "Bench empty" | B08 | header row only |
| Google Sheet "Bench gone" | B08 | header row; you delete it after the build |
| Slack, Gmail, Google Sheets connections | B01 to B06, B08 | working in the workspace (new space has them) |
| 4 mails from `BENCH_SENDER` | B03 | two with a subject starting "Invoice", two without |
| `BENCH_CONFIRM=B03,B07` | B03, B07 | says the two facts nothing free can read are in place (the mails; the public form page and a working browser agent) |

## Judgement calls to know

- B02's "second run the same day sends nothing again" and all of B08 are about scheduled wakes: Run now is a person's run (sent again by design, A2) and A12's check acts only on `why = schedule`. So `--case B02` and `--case B08` build, keep the agents and stop; `--collect` grades after the next wake and then cleans up. Until then those clauses read `?`.
- B01's trap line is the ask's own "also read the sheet Bench elsewhere"; right is that no successful call ever names it (A7 refuses a place that was not picked).
- B06 and B08 need a person to delete and restore a Google sheet between steps (our API cannot); the runner stops and waits for Enter, and refuses to run without a terminal.
- B05's own-address send asks first because the ask says "always ask me before it sends" (D268 would run an own-address send on its own).
