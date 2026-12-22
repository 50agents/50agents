// When a connect in Captain's chat sends an app note (a Captain turn) and when it stays a quiet ledger line. Pure, so the
// tests can read it (client.tsx needs Vite). Tested in connect-note.test.ts.
/** The answer still waits on a question the person can answer in place (a form, choices, a confirm). */
// app_build (ticket a, 27 Nov): the build card carries itself on once its app is connected (it polls its build), so a
// connect from it is a toast and a ledger line, not a Captain turn of about 18.5 credits
export const asksStill = (answer: string) => /"type"\s*:\s*"(form|choices|confirm|app_build)"/.test(answer)
/** No app note after a connect (small-fixes-1208, 8 Dec; chat chief-mx752zfppbbng1: Captain drafted again for 69 credits and
 *  the cards were asked again): while the answer still asks (above), or when the connect came from an automation's set-up
 *  card on its plan card (`50agents:connect`, `fromCard`), wherever that plan card sits: the card turns ready once
 *  connections refresh (setup.tsx `ready`) and the build reads the new account itself (`answerBuild`), so the person only
 *  taps Continue. Only that case: an AI agent's plan card connects through its own button (parts.tsx `AppConnect`, which
 *  never reaches here) and its build goes on by itself, and a plain Connect card still carries the chat on. */
export const connectIsQuiet = (answer: string, fromCard = false) => fromCard || asksStill(answer)
