// Autonomy's words: what kinds of change an agent may make in the person's apps without asking first.
// Pure, shared by the server, the screen and the features that ask (Tasks). Reading is always alone.

export const ACT_KINDS = ["change", "delete", "to_you", "outside", "money", "access"] as const
export type ActKind = (typeof ACT_KINDS)[number]

/** The three that ask first by default in the plan (money, people outside, access): turning one on asks once more. */
export const GUARDED: readonly ActKind[] = ["outside", "money", "access"]

export const ACT_WORDS: Record<ActKind, { label: string; detail: string }> = {
  change: { label: "Change things", detail: "Create, update, label, draft" },
  delete: { label: "Delete", detail: "Delete, archive, cancel" },
  to_you: { label: "Send to you", detail: "To your own connected accounts" },
  outside: { label: "Send to people outside", detail: "Emails, messages, posts to anyone else" },
  money: { label: "Spend money", detail: "Pay, charge, refund, order" },
  access: { label: "Give access", detail: "Share, invite, change who can see" },
}

// Word lists checked against 382 real actions of 17 apps (viaSocket's listActions, 14 Nov: Gmail, Slack, Stripe,
// Razorpay, QuickBooks, Shopify, Drive, Sheets, Calendar, HubSpot, Mailchimp, Notion, GitHub, Trello, Asana, Airtable,
// Zoho CRM). viaSocket gives an action no read, money or access flag (key, name and description only), so its words
// decide, and anything not clearly placed is "unsure", which always asks (P17, 14 Nov).
/** Gives or takes away someone's access: who can see, join or own something. Checked first, so it wins over money. */
const ACCESS = new Set(["share", "sharing", "unshare", "invite", "invitation", "grant", "revoke", "permission", "permissions", "access", "public",
  "member", "members", "membership", "user", "users", "collaborator", "collaborators", "guest", "guests", "owner", "ownership", "role", "roles", "admin", "admins"])
/** Moves money or commits to a charge. */
const MONEY = new Set(["pay", "pays", "payment", "payments", "payout", "payouts", "charge", "charges", "capture", "refund", "refunds", "invoice", "invoices",
  "purchase", "order", "orders", "buy", "checkout", "transfer", "transfers", "settlement", "settlements", "subscription", "subscriptions", "subscribe",
  "price", "prices", "plan", "plans", "discount", "coupon", "coupons", "billing", "bill", "bills", "transaction", "transactions", "fund", "funds",
  "payroll", "expense", "expenses", "wallet", "credit", "debit"])
const READS = new Set(["get", "list", "search", "find", "fetch", "read", "lookup", "retrieve", "count", "check", "download", "export", "query"])
/** Words that make a "find" or "get" more than a read (Find_Or_Create_Record). */
const WRITES = new Set(["create", "update", "add", "delete", "remove", "set", "send", "insert", "upsert", "write", "move", "archive", "modify", "edit"])
const DELETE = new Set(["delete", "remove", "trash", "archive", "archieve", "cancel", "unsubscribe", "clear", "void", "close", "deactivate", "disable", "purge", "destroy", "permanently"])
/** Reaches people: a message, a post, a comment others see, an invite to an event. */
const REACH = new Set(["send", "reply", "forward", "post", "publish", "notify", "message", "messages", "email", "sms", "tweet", "comment", "comments",
  "mention", "dm", "attendee", "attendees", "campaign", "reminder", "reaction"])
/** People words that are access only when the action is not tagging, labelling or noting them. */
const PEOPLE = new Set(["member", "members", "user", "users"])
const MARKS = new Set(["tag", "tags", "label", "labels", "note", "notes"])
/** First words that make or edit something others then see (with a reach word later in the key). */
const WRITE_VERBS = new Set(["create", "add", "edit", "update", "post", "write", "chat", "find"])
const CHANGE = new Set(["create", "add", "update", "edit", "modify", "set", "insert", "append", "upload", "copy", "duplicate", "move", "rename", "replace",
  "mark", "label", "labels", "tag", "tags", "star", "pin", "assign", "attach", "complete", "adjust", "format", "batch", "upsert", "restore", "apply",
  "convert", "merge", "save", "write", "patch", "change", "draft"])

/**
 * What kind of change an app action makes, from its key (and its name when given: Send_Email, Share_File_With_Anyone),
 * or "read", or "unsure", which no setting lets run alone. Order: access, then money (both looked for in every word, as
 * they matter most: Create_Refund spends money though it starts with "create"), a pure read, a delete, a reach, a change.
 * `toSelf`: every address it reaches is one of the person's own connected accounts.
 */
export function actKindOf(key: string, o: { toSelf?: boolean; name?: string } = {}): ActKind | "read" | "unsure" {
  const words = `${key} ${o.name ?? ""}`.split(/[^A-Za-z0-9]+|(?<=[a-z])(?=[A-Z])/).map(w => w.toLowerCase()).filter(Boolean)
  const has = (s: Set<string>) => words.some(w => s.has(w))
  const first = words[0] ?? ""
  if (READS.has(first) && !words.slice(1).some(w => WRITES.has(w))) return "read" // reads touch nothing, whatever they read about
  // tagging or noting a member or user changes a record, not who has access (Add_Tags_to_Audience_Member)
  const marks = words.some(w => MARKS.has(w))
  if (words.some(w => ACCESS.has(w) && !(PEOPLE.has(w) && marks))) return "access"
  if (has(MONEY)) return "money"
  if (DELETE.has(first) || (words[1] && DELETE.has(words[1]) && first === "permanently")) return "delete"
  const reach = o.toSelf ? "to_you" : "outside"
  // a calendar event invites its guests (Create_Calendar_Event, Update_Event)
  if (words.includes("event") && (words.includes("calendar") || /^(create|update)_event$/i.test(key))) return reach
  // a draft is only a change: nothing reaches anyone until it is sent. A word like "email" reaches people only when the
  // action makes or edits one (Send_Email, Edit_Channel_Message), not when it files one (Modify_Email_Labels).
  if (!words.includes("draft") && (REACH.has(first) || (has(REACH) && !marks && WRITE_VERBS.has(first)))) return reach
  if (has(DELETE)) return "delete"
  if (has(CHANGE)) return "change"
  return "unsure"
}

/**
 * Agent kinds that do not read these switches today (P18, 14 Nov): what they do instead, in one line. Only Captain and
 * AI agents (Tasks' run_action) follow the switches. Making these obey them is parked for the team.
 */
export const FIXED_RULE: Record<string, string> = {
  automation: "Automations follow their own fixed rule: a send to you goes alone, a send to anyone else asks you each time.",
  browser: "Browser agents always ask before submitting anything on a site.",
  app: "An app acts only when you use its screens. Its AI agents each have their own row here.",
}

/** "Asks first on everything", or "Acts alone on: changes, deletes". */
export function aloneWords(alone: ActKind[]) {
  if (!alone.length) return "Asks first on everything"
  return `Acts alone on: ${alone.map(k => ACT_WORDS[k].label.toLowerCase()).join(", ")}`
}
