/** What the test ran on, in the person's words (P160: "Real, from your account" and "your real data" read as cold):
 *  the start's newest item, an email when the start is a mail app (Gmail, Outlook), else an item. `app` is the app's name or slug.
 *  A schedule has no item (P169 d, piece B live: "Tested on your latest item" though nothing came in): it says "just now". */
export const latestWord = (app?: string) => (/mail|outlook/i.test(app ?? "") ? "email" : "item")
/** True when a plan starts only by a schedule: no app event and no call to take an item from. */
export const isScheduleStart = (starts?: { type?: string }[]) => !!starts?.some(s => s.type === "schedule") && !starts.some(s => s.type === "event" || s.type === "call")
/** The card's line above the steps' test result. `start` is the first station (a schedule's has the clock mark). */
export const testedOn = (start?: { app?: { name?: string }; mark?: string }) => (start?.mark === "clock" ? "Tested just now" : `Tested on your latest ${latestWord(start?.app?.name)}`)
/** The same in a sentence: "on your latest email" or, for a schedule, "just now". */
export const ranOn = (app?: string, schedule = false) => (schedule ? "just now" : `on your latest ${latestWord(app)}`)
/** "Testing it on your latest email, nothing sent" or, for a schedule, "Testing it now, nothing sent". */
export const testingOn = (app?: string, schedule = false) => (schedule ? "now" : `on your latest ${latestWord(app)}`)
