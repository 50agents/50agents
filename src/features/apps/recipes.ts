// Recipes: one per kind of app (never called a playbook: Playbooks is the gallery, D203, where recipes also show). The AI starts from the closest one and fits it to what the person said;
// with none close, it composes from the same parts. Each recipe must pass check() (recipes.test.ts), and its sample asks
// are what the nightly build test runs (slice 4).
import type { AppSpec } from "./spec"

export type Slot = { key: string; q: string; choices: string[]; usual: string; shows: string[] }
export type Recipe = {
  key: string
  name: string
  /** For the AI: when this recipe fits. */
  when: string
  /** What the person might say. */
  asks: string[]
  /** The facts it needs (at most 3). Code works out which are still open; each answer (or "the usual") shows its parts at
   *  once on the build canvas: "duty:<key>", "view:<screen key>", "numbers". */
  /** Asked in this order, all of them unless their words already settle one (D212: no guessing). */
  slots: Slot[]
  /** What is coming, said while it is being settled, so build mode never looks stalled. */
  hint: string
  /** Parts decided by the recipe itself (no question about them), shown once the recipe is known. */
  base?: string[]
  spec: AppSpec
}

const STAGES = ["New", "Contacted", "Replied", "Won", "Lost"]

export const RECIPES: Recipe[] = [
  {
    key: "leads",
    name: "Leads",
    hint: "A pipeline for your leads, with who to follow up today",
    base: ["numbers", "view:pipeline", "view:follow_up"],
    when: "Tracking people or companies who might buy, moving them through stages and following up: leads, prospects, a sales pipeline, a simple CRM.",
    asks: ["Track my leads and follow up until they reply", "I need a simple CRM for my sales", "Keep a pipeline of the companies I'm talking to"],
    slots: [
      { key: "source", q: "Where do new leads come from?", choices: ["Emails to me", "My website form", "A spreadsheet", "I add them by hand"], usual: "Emails to me", shows: ["duty:bring_in"] },
      { key: "follow", q: "Should follow-ups go out from your email?", choices: ["Yes, after I approve each one", "No, just remind me"], usual: "Yes, after I approve each one", shows: ["duty:follow_up", "duty:replies"] },
    ],
    spec: {
      recipe: "leads",
      lists: [{
        key: "leads", name: "Leads", one: "Lead", title: "name",
        fields: [
          { key: "name", label: "Name", type: "text" },
          { key: "email", label: "Email", type: "email" },
          { key: "phone", label: "Phone", type: "phone" },
          { key: "company", label: "Company", type: "text" },
          { key: "source", label: "Source", type: "choice", options: ["Website", "Referral", "Email", "Event", "Other"] },
          { key: "stage", label: "Stage", type: "choice", options: STAGES },
          { key: "value", label: "Deal size", type: "money", currency: "USD" },
          { key: "last_contact", label: "Last contact", type: "date" },
          { key: "next_follow_up", label: "Next follow-up", type: "date" },
          { key: "notes", label: "Notes", type: "long" },
        ],
      }],
      screens: [
        { key: "pipeline", name: "Pipeline", parts: [{ type: "board", list: "leads", group: "stage", card: ["company", "value", "next_follow_up"], total: "value" }] },
        { key: "follow_up", name: "Follow up", parts: [{ type: "table", list: "leads", columns: ["name", "company", "stage", "last_contact", "next_follow_up"], sort: { field: "next_follow_up" }, where: [{ field: "next_follow_up", op: "filled" }, { field: "stage", op: "not", value: "Won" }, { field: "stage", op: "not", value: "Lost" }] }] },
        { key: "all_leads", name: "All leads", parts: [{ type: "table", list: "leads", columns: ["name", "company", "email", "stage", "value", "source"], sort: { field: "_created", desc: true } }] },
      ],
      overview: [
        { label: "New this week", list: "leads", where: [{ field: "_created", op: "within_days", value: 7 }] },
        { label: "Follow up today", list: "leads", where: [{ field: "next_follow_up", op: "by_today" }, { field: "stage", op: "not", value: "Won" }, { field: "stage", op: "not", value: "Lost" }] },
        { label: "Open deals", list: "leads", sum: "value", where: [{ field: "stage", op: "not", value: "Won" }, { field: "stage", op: "not", value: "Lost" }] },
        { label: "Won", list: "leads", where: [{ field: "stage", op: "is", value: "Won" }] },
      ],
      crew: [
        { key: "closer", name: "Closer", kind: "agent", duties: [
          { key: "bring_in", title: "Brings in new leads from your email", apps: ["gmail"], asks: [],
            starts: { on: "schedule", days: ["mon", "tue", "wed", "thu", "fri"], time: "09:00" },
            does: "Read the emails of the last day in Gmail. Pick out the ones from new people asking to buy, asking for a quote or filling in the website form. For each one not already in Leads (look them up by email first), add a lead: name, email, phone and company if given, Source Website or Email, Stage New, and in Notes one line on what they asked. Never reply to anyone." },
          { key: "replies", title: "Notices replies", apps: ["gmail"], asks: [],
            starts: { on: "schedule", days: ["mon", "tue", "wed", "thu", "fri"], time: "09:00" },
            does: "Look in Gmail for replies from the last day. For each one from someone in Leads who is Contacted (look them up by email), set Stage to Replied and note one line on what they said. Never reply." },
          { key: "follow_up", title: "Follows up quiet leads", apps: ["gmail"], asks: ["Sending any email"],
            starts: { on: "quiet", list: "leads", field: "last_contact", days: 3, where: [{ field: "stage", op: "is", value: "Contacted" }] },
            does: "For each lead you are given, read your last email thread with them in Gmail. If they have replied, set Stage to Replied and note it. If not, write a short, friendly follow-up in the same thread that moves to the next step, and send it (it waits for the person's yes before it goes). Then set Last contact to today and Next follow-up to 3 days from today, and note on the lead what you sent." },
        ] },
        { key: "scout", name: "Scout", kind: "browser", duties: [
          { key: "research", title: "Looks up each new lead's company", apps: [], asks: [],
            starts: { on: "added", list: "leads", where: [{ field: "company", op: "filled" }] },
            does: "For each lead you are given, find their company's website and read it. Add a note on the lead: what the company does, about how big it is, and one thing worth knowing before the first call. Change nothing else." },
        ] },
      ],
    },
  },
  {
    key: "requests",
    name: "Customer requests",
    hint: "A desk for every request, the urgent ones first",
    base: ["numbers", "view:desk", "view:urgent"],
    when: "Questions, problems and requests from customers that someone must answer and close: support tickets, a help desk, service requests, complaints.",
    asks: ["Help me answer customer requests", "I want a simple ticket desk for support emails", "Track complaints until they're solved"],
    slots: [
      { key: "channel", q: "Where do requests come in?", choices: ["Email", "A form on my website", "WhatsApp", "I add them by hand"], usual: "Email", shows: ["duty:sort"] },
      { key: "replies", q: "Should replies go out from your email?", choices: ["Yes, after I approve each one", "No, I'll reply myself"], usual: "Yes, after I approve each one", shows: ["duty:reply"] },
    ],
    spec: {
      recipe: "requests",
      lists: [{
        key: "requests", name: "Requests", one: "Request", title: "subject",
        fields: [
          { key: "subject", label: "Subject", type: "text" },
          { key: "customer", label: "Customer", type: "text" },
          { key: "email", label: "Email", type: "email" },
          { key: "status", label: "Status", type: "choice", options: ["New", "Waiting on us", "Waiting on them", "Solved"] },
          { key: "priority", label: "Priority", type: "choice", options: ["Low", "Normal", "Urgent"] },
          { key: "kind", label: "Kind", type: "choice", options: ["Question", "Problem", "Request", "Complaint"] },
          { key: "due", label: "Answer by", type: "date" },
          { key: "details", label: "Details", type: "long" },
        ],
      }],
      screens: [
        { key: "desk", name: "Desk", parts: [{ type: "board", list: "requests", group: "status", card: ["customer", "priority", "due"] }] },
        { key: "urgent", name: "Urgent", parts: [{ type: "table", list: "requests", columns: ["subject", "customer", "status", "due"], sort: { field: "due" }, where: [{ field: "priority", op: "is", value: "Urgent" }, { field: "status", op: "not", value: "Solved" }] }] },
        { key: "all_requests", name: "All requests", parts: [{ type: "table", list: "requests", columns: ["subject", "customer", "kind", "status", "priority", "due"], sort: { field: "_created", desc: true } }] },
      ],
      overview: [
        { label: "Open", list: "requests", where: [{ field: "status", op: "not", value: "Solved" }] },
        { label: "Late", list: "requests", where: [{ field: "due", op: "before_today" }, { field: "status", op: "not", value: "Solved" }] },
        { label: "Urgent", list: "requests", where: [{ field: "priority", op: "is", value: "Urgent" }, { field: "status", op: "not", value: "Solved" }] },
        { label: "Solved this week", list: "requests", where: [{ field: "status", op: "is", value: "Solved" }, { field: "_updated", op: "within_days", value: 7 }] },
      ],
      crew: [
        { key: "desk", name: "Desk", kind: "agent", duties: [
          { key: "sort", title: "Sorts each new request", apps: [], asks: [],
            starts: { on: "added", list: "requests" },
            does: "For each request you are given, read its subject and details. Set Kind (Question, Problem, Request or Complaint) and Priority (Urgent only when something is broken, money is at stake or the customer is upset; else Normal or Low). If Answer by is empty, set it to tomorrow for Urgent and in 2 days for the rest. Note one line on why." },
          { key: "reply", title: "Drafts a reply to each question", apps: ["gmail"], asks: ["Sending any email"],
            starts: { on: "changed", list: "requests", field: "kind", to: "Question" },
            does: "For each request you are given, write a short, clear reply to the customer from what the business knows (look it up in memory). If you are not sure of the answer, do not guess: note what you would need to know. Send the reply to the customer's email (it waits for the person's yes before it goes), set Status to Waiting on them, and note what you sent." },
        ] },
      ],
    },
  },
  {
    key: "invoices",
    name: "Invoices to collect",
    hint: "What is owed to you, the late ones first",
    when: "Money owed to the business: invoices sent to clients, what is paid, what is late, chasing payment.",
    asks: ["Chase my unpaid invoices", "Track which clients have paid me", "Remind clients before invoices are due"],
    slots: [
      { key: "where", q: "Where are your invoices now?", choices: ["In my email", "A spreadsheet", "My accounting app", "I'll add them"], usual: "I'll add them", shows: ["view:all_invoices"] },
      { key: "currency", q: "Which currency?", choices: ["USD", "INR", "EUR", "GBP"], usual: "USD", shows: ["numbers", "view:to_collect"] },
      { key: "remind", q: "Should reminders go out from your email?", choices: ["Yes, after I approve each one", "No, just tell me"], usual: "Yes, after I approve each one", shows: ["duty:remind", "view:late"] },
    ],
    spec: {
      recipe: "invoices",
      lists: [{
        key: "invoices", name: "Invoices", one: "Invoice", title: "number", unique: "number",
        fields: [
          { key: "number", label: "Invoice", type: "text" },
          { key: "client", label: "Client", type: "text" },
          { key: "email", label: "Email", type: "email" },
          { key: "amount", label: "Amount", type: "money", currency: "USD" },
          { key: "sent", label: "Sent", type: "date" },
          { key: "due", label: "Due", type: "date" },
          { key: "status", label: "Status", type: "choice", options: ["Draft", "Sent", "Reminded", "Paid", "Written off"] },
          { key: "notes", label: "Notes", type: "long" },
        ],
      }],
      screens: [
        { key: "to_collect", name: "To collect", parts: [{ type: "board", list: "invoices", group: "status", card: ["client", "amount", "due"], total: "amount" }] },
        { key: "late", name: "Late", parts: [{ type: "table", list: "invoices", columns: ["number", "client", "amount", "due", "status"], sort: { field: "due" }, where: [{ field: "due", op: "before_today" }, { field: "status", op: "not", value: "Paid" }, { field: "status", op: "not", value: "Written off" }] }] },
        { key: "all_invoices", name: "All invoices", parts: [{ type: "table", list: "invoices", columns: ["number", "client", "amount", "sent", "due", "status"], sort: { field: "sent", desc: true } }] },
      ],
      overview: [
        { label: "Still to collect", list: "invoices", sum: "amount", where: [{ field: "status", op: "not", value: "Paid" }, { field: "status", op: "not", value: "Written off" }, { field: "status", op: "not", value: "Draft" }] },
        { label: "Late", list: "invoices", sum: "amount", where: [{ field: "due", op: "before_today" }, { field: "status", op: "not", value: "Paid" }, { field: "status", op: "not", value: "Written off" }] },
        { label: "Paid this month", list: "invoices", sum: "amount", where: [{ field: "status", op: "is", value: "Paid" }, { field: "_updated", op: "within_days", value: 30 }] },
      ],
      crew: [
        { key: "collector", name: "Collector", kind: "agent", duties: [
          { key: "remind", title: "Reminds clients of late invoices", apps: ["gmail"], asks: ["Sending any email"],
            starts: { on: "quiet", list: "invoices", field: "due", days: 1, where: [{ field: "status", op: "is", value: "Sent" }] },
            does: "For each invoice you are given, write a short, polite reminder to the client's email: the invoice, the amount, the due date, and how to pay if the business has told you. Send it (it waits for the person's yes before it goes), note on the invoice what you sent, and set Status to Reminded with records_change and the send's need id, never before: it is then made only once the email has gone." },
        ] },
      ],
    },
  },
]

export const recipeOf = (key: string | undefined) => RECIPES.find(r => r.key === key)
