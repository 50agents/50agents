// What the model needs to know to ask an app the right question (P36, 17 Nov). A person says "unread", "starred", "unanswered":
// the app holds that as a label or a filter, not as words in the mail, so a search for the word finds nothing. Tips ride on
// app_actions and action_inputs (the same tools for Captain and every AI agent), so no prompt has to repeat them.
// Pure: tested in tips.test.ts. Written from the real Gmail catalog (viaSocket, 17 Nov 2026), never from memory of its fields.

/** For every app: a state is a filter the app has. */
export const STATE_TIP = "A state the person names (unread, starred, important, open, paid, unanswered) is a label, status or filter the app keeps, not a word inside the items: never search for the word. Use the state field or filter the action offers, then say in your answer which one you used. Do not add a date window to a state filter: an old item is still unread or open."

/** Gmail's state, in the app's own words. System labels are real label ids spelled in capitals; they work in every field that takes a label. */
const GMAIL = [
  "Gmail keeps state as labels. Unread is the system label UNREAD, the inbox is INBOX, starred is STARRED, important is IMPORTANT. A system label's id is its name, so write it exactly in capitals wherever a label is asked for.",
  "Unread mail: Search_Email_Messages with search_mode \"ai\" and ai_query written as Gmail search words: \"is:unread in:inbox\". Plain English (\"my unread emails\") finds nothing. Or search_mode \"manual\", query [\"label\"], searchFields.labelIds [\"UNREAD\",\"INBOX\"]. Other Gmail words: is:starred, is:important, in:inbox, from:name, newer_than:7d.",
  "Do not search for the word \"unread\" in a subject or body, and do not add \"from the last 30 days\" to an unread search.",
  "To mark a message read, only when the person asked for it: Modify_Email_Labels with config.operation \"remove\", config.label [\"UNREAD\"], config.useThreadId \"use_message\" and its message id in config.messageId. An AI agent remembers what it handled by itself, so it does not mark mail read to remember. Before replying, skip a thread whose latest message is already from the person's own address.",
  "Gmail has no \"unanswered\" flag. Take the thread (Get_Thread_Replies) and see who wrote last.",
  "A search already brings each email's sender, subject and text (ask for from, subject, body in select_response_fields): summarise from it, and open a single email (Get_Gmail_Message_by_ID) only when its text is cut off and the job needs the rest. A search's totalResults counts only the emails on that page (a page holds up to about 200), not every match; a nextPageToken means there are more. Gmail has no total count (VIASOCKET-PENDING, requestId row4tmmkasi1): when there are more than one page, say \"more than N\" instead of paging to count, unless the job needs the exact number; each page takes about 30 seconds.",
  "A reply that goes out now is Reply_To_Thread (to the sender, with the thread's id), so it lands in its thread; it sends, so it asks the person first. A draft reply (whenever the person asked for drafts) is Create_Email_Draft with threadId and replyToMessageId from the search, subject \"Re: \" plus the original subject, to the sender, messageType HTML and the text in htmlBody (required, simple HTML): it is saved inside its thread and runs on its own. Create_Email_Draft without threadId starts a new email.",
  "In a search answer each email's body is an object { plain, html }: read body.plain (in run_code: String(e.body?.plain ?? \"\")); from and subject are strings.",
]
/** Notion's own limits (bench, 21 Nov: Create_Page refused a 3,197-character paragraph). */
const NOTION = [
  "Notion takes at most 2,000 characters in one text block. For a page with more, split the content into several paragraph or bulleted blocks of under 2,000 characters each, or create the page short and add the rest with Add_Content_to_Page.",
]

/** Google Calendar (bench, 21 Nov: List_all_Events failed on "Missing calendarId"). */
const CALENDAR = [
  "The person's own calendar is calendarId \"primary\" (tested 21 Nov with List_all_Events, date_mode \"relative\"). Say which days the events cover, from each event's own start time.",
]

const BY_APP: Record<string, string[]> = { gmail: GMAIL, notion: NOTION, "google-calendar": CALENDAR }

/** The tips for an app (and, when given, the action it is asked about: Gmail's search and label actions get all of it). */
export function tipsFor(app: string, key?: string): string[] {
  const own = BY_APP[app.toLowerCase()] ?? []
  const wanted = !key || /^(search|list|get_?all|find|modify|reply|get_thread|create|add|update|send)/i.test(key) || !own.length
  return wanted ? [STATE_TIP, ...own] : [STATE_TIP]
}

/** A field description that tells the model it needs an id it cannot know, where a name works: Gmail's Label says "system or custom
 *  label names and IDs are resolved" yet carries "An id from the user's account, not a display name", and Modify_Email_Labels'
 *  label carries the same line though a system label's id is its name (UNREAD). Without this the field was dropped (or the
 *  model gave up on UNREAD). Other apps keep the line: their ids really are unknowable. */
export function clearerDescription(desc: string, app = ""): string {
  if (!/An id from the user's account, not a display name\./.test(desc)) return desc
  const namesWork = /names? (and|or) ids?|resolved/i.test(desc) || (app.toLowerCase() === "gmail" && /labels?\b/i.test(desc))
  return namesWork ? desc.replace(/\s*—?\s*An id from the user's account, not a display name\./, " System labels (UNREAD, INBOX, STARRED, IMPORTANT) are written by name.") : desc
}

/** Words of a plain query that name a state: those searches are never narrowed to a window (an old unread mail is still unread). */
export const STATE_WORDS = /\b(unread|is:unread|label:\w+|starred|is:starred|important|is:important|in:inbox|inbox|unanswered|open|pending|overdue|unpaid)\b/i
