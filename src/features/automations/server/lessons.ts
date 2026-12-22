// What the builder knows (harness batch 4). Reviewed lessons per app live here, in the code, so every change to them is
// reviewed like code (Gemini's report and the team, 17 Nov: the builder proposes, a person approves; one bad lesson would poison
// every build). They are given only when that app is in a build. The builder proposes new ones (`propose`, kept in
// automations_lesson for review); a person moves the good ones here. Workspace facts (which sheet holds orders) and good
// past builds are learned per workspace, in store.ts. Pure apart from the store.
import * as S from "./store"

/** Reviewed, per app slug. Each line was learned on a real run (date and where in the comment). */
const LESSONS: Record<string, string[]> = {
  gmail: [
    // P36, P43 (17 Nov, job 1 on real Gmail)
    "Search_Email_Messages: use search_mode \"ai\" with ai_query written in Gmail search words (after:{window.after_unix}, from:github.com, subject:invoice, is:unread). Plain English finds nothing.",
    "Search_Email_Messages answers {\"emails\": [...], \"totalResults\": n}; nothing found can come back as a bare {\"nextPageToken\": \"\"}. Later steps read \"<step>.emails\".",
    // 21 Nov, measured on new space (10 emails): the search's body.plain is the same text Get_Gmail_Message_by_ID gives,
    // character for character, and an email with only HTML has no plain text in either (its text is read from the HTML
    // before an AI step sees it). The 20 Nov lesson said "a short snippet" and made every summary read each email twice.
    "Each email in a Search_Email_Messages answer already has its full text (body.plain, the same as Get_Gmail_Message_by_ID gives), with its sender, subject and date. Summarise, pull out amounts or decide from the search's answer itself: never fetch each email again (it adds 25 reads a run and nothing new). An email with only HTML is read from its HTML before an AI step sees it.",
    // P45 (17 Nov, live check): a search of 200 to 500 emails ran past viaSocket's 58 s step limit
    "Gmail reads about one email a second: ask for 25 at most (pagination.maxResults).",
    // live bench, 18 Nov: the builder looped on "more than 25 match" instead of planning
    "More than 25 matches is normal: keep 25, count with the answer's totalResults, and say \"the first 25 of about N\" in the report (the total is an estimate). Never page with nextPageToken.",
    "A search in an automation that also emails a report with a fixed subject must leave that subject out (-subject:\"<the subject>\"), or the next run finds its own report.",
  ],
  "google-sheets": [
    // P34 (14 Nov, an empty sheet)
    "A sheet is named by its spreadsheet id (from its link: docs.google.com/spreadsheets/d/<id>/) and a tab id; the first tab is \"0\".",
    "An empty sheet has no real row to read: plan from its column names.",
    // 20 Nov, "+ Make a new one"
    "A new spreadsheet: make Create_a_Spreadsheet {spreadsheet_title}, then Create_Subsheet {spreadsheet_Id: its id, sheet_title, column_names: \"Date, From, Subject\"} so its tab has the header row; plan Add_New_Row_to_Sheet with that spreadsheet_Id, the new tab's id as grid_Id, column_key true and column_selected the same column names.",
    // 24 Nov, Testing 16: the reminders never read the lookup's rows
    "Lookup_Spreadsheet_Rows and Get_Rows_From_Range answer a list of rows at the top, each row an object keyed by its column name, plus _rowNumber: [{\"_rowNumber\": 2, \"Status\": \"Unpaid\", \"Email\": \"…\"}]. Loop over the step itself (\"each\": {\"over\": \"<step>\"}) and read item.<Column name> exactly as the header is written; count them with {\"count\": \"<step>\"}. Never <step>.rows or <step>.data: they do not exist.",
    // 2 Dec, P172: part 2 of a system went round for 240 credits checking how an update finds its row
    "A Sheets row event (Row_Added_Or_Updated) carries the row's own number as event._rowNumber (row 1 is the header, so a data row is 2 or more). Update_Spreadsheet_Row's record (Row Number) is {\"from\": \"event._rowNumber\"}: that is how an update finds the row that started it. Never look the row up, read it back or test the number against the sheet; a tab with no data rows yet is normal, and a test on a made-up row only checks the wiring.",
    // 20 Nov, set-up cards
    "Add_New_Row_to_Sheet: the person's set-up chooses spreadsheet_Id, grid_Id and column_selected; the row's values go in column_name.<column name>, one field per chosen column, exactly as named (column_name.Date: {\"from\": \"event.date\"}).",
  ],
}

/** The reviewed lessons for the apps in a build. */
export const lessonsFor = (app: string): string[] => LESSONS[app.toLowerCase()] ?? []

/** A lesson the builder learned the hard way, kept for a person to review (never used until it is moved into LESSONS). */
export function propose(app: string, text: string, build: string) {
  const t = text.replace(/\s+/g, " ").trim().slice(0, 400)
  if (t.length < 12 || lessonsFor(app).some(l => l.toLowerCase() === t.toLowerCase())) return false
  S.addLesson(app.toLowerCase().slice(0, 60), t, build)
  return true
}

/** Words shared by two texts, for picking a past build like this one (no embeddings: a handful of builds per workspace). */
const tokens = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9ऀ-ॿ ]+/g, " ").split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)))
const STOP = new Set(["the", "and", "for", "from", "with", "that", "this", "every", "each", "into", "when", "then", "them", "their", "your", "mine", "send", "email", "emails"])
export function similar<T extends { job: string }>(job: string, all: T[], n = 2): T[] {
  const want = tokens(job)
  return all.map(x => ({ x, score: [...tokens(x.job)].filter(w => want.has(w)).length })).filter(r => r.score >= 2).sort((a, b) => b.score - a.score).slice(0, n).map(r => r.x)
}
