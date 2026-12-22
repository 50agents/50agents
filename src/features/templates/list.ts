// The templates: a short, curated set of ready-made AI agents, browser agents, automations and apps, by job.
// Shared by the screen, the server (Chief's prompt) and Onboarding's "Start here" (`STARTS`). Plain data, no imports, so
// any side may read it. Apps' templates name one of the Apps builder's recipes (`recipe`); the recipe itself stays theirs.
// Every app here is in viaSocket's catalog (service ids from `search_apps`, 12 Nov 2026).
import { CHIEF } from "@/lib/product"

export type Job = "sales" | "support" | "finance" | "ops" | "personal"
export type Kind = "normal" | "browser" | "automation" | "app" | "once"
export type AppRef = { name: string; serviceId: string; icon: string }
export type Template = {
  key: string
  job: Job
  kind: Kind
  title: string
  /** What it does, one line. */
  does: string
  /** The apps it needs; none means no app. */
  apps: AppRef[]
  /** Sent to Chief as the person's own words; Chief fits it to the business and plans it before anything is built. */
  ask: string
  /** The Apps builder's recipe it starts from (kind "app"); shown only when that recipe exists. */
  recipe?: string
  /** On Onboarding's "Start here" block: what it needs and what comes of it, in a few words. */
  start?: { order: number; needs: string; gets: string; icon: "mail" | "globe" | "tag" | "list" }
}

export const JOBS: { key: Job; name: string }[] = [
  { key: "sales", name: "Sales" },
  { key: "support", name: "Support" },
  { key: "finance", name: "Finance" },
  { key: "ops", name: "Ops" },
  { key: "personal", name: "Personal" },
]

export const KIND_WORD: Record<Kind, string> = { normal: "AI agent", browser: "browser agent", automation: "automation", app: "app", once: `done now by ${CHIEF}` }

const ICON = "https://stuff.thingsofbrand.com/"
const GMAIL: AppRef = { name: "Gmail", serviceId: "rowo0bqrhj5g", icon: `${ICON}gmail.com/images/imge_idrA5FDGTH_1763454052978.svg` }
const SHEETS: AppRef = { name: "Google Sheets", serviceId: "rowqm5xi2", icon: `${ICON}google.com/images/img4_googlesheet.png` }
const SLACK: AppRef = { name: "Slack", serviceId: "rowbu58rc", icon: `${ICON}slack.com/images/img668216333e_slack.jpg` }
const HUBSPOT: AppRef = { name: "HubSpot", serviceId: "rowqfz6bv", icon: `${ICON}hubspot.com/images/img61728fea98_hubspot.jpg` }
const STRIPE: AppRef = { name: "Stripe", serviceId: "rowr25lbhrq6", icon: `${ICON}stripe.com/images/img67eab239fe_stripe.jpg` }
const SHOPIFY: AppRef = { name: "Shopify", serviceId: "rowyvmqz30q7", icon: `${ICON}shopify.com/images/img6fb21a1332_shopify.jpg` }
const CALENDAR: AppRef = { name: "Google Calendar", serviceId: "rowkhibv5efp", icon: `${ICON}google.com/images/img7_Google-Calendar.png` }

export const TEMPLATES: Template[] = [
  // Sales
  { key: "leads", job: "sales", kind: "app", recipe: "leads", title: "Track leads and follow up",
    does: "An app for your leads: a pipeline, who to follow up today, and a crew that brings leads in from your email.",
    apps: [GMAIL], ask: "Track my leads and follow up",
    start: { order: 4, needs: "Your email", gets: "an app", icon: "list" } },
  { key: "quiet-deals", job: "sales", kind: "normal", title: "Follow up quiet deals",
    does: "Each weekday morning, finds HubSpot deals with no reply in 5 days and drafts a follow-up for you to approve.",
    apps: [HUBSPOT, GMAIL], ask: "Set up an AI agent that finds my HubSpot deals with no reply in 5 days every weekday at 9:00 and drafts a follow-up email for me to approve" },
  { key: "lead-to-slack", job: "sales", kind: "automation", title: "New lead to your sheet and Slack",
    does: "Each new HubSpot contact is added to your Google Sheet and posted in a Slack channel.",
    apps: [HUBSPOT, SHEETS, SLACK], ask: "Set up an automation: every new HubSpot contact is added as a row to my Google Sheet and posted in a Slack channel" },
  // Support
  { key: "requests", job: "support", kind: "app", recipe: "requests", title: "Customer requests desk",
    does: "An app for requests: a desk by status, urgent ones first, replies drafted for you to approve.",
    apps: [GMAIL], ask: "Keep track of customer requests and draft the replies" },
  { key: "support-replies", job: "support", kind: "normal", title: "Draft replies to support email",
    does: "Reads new support email, answers from what it knows about your business, and asks you before anything is sent.",
    apps: [GMAIL], ask: "Set up an AI agent that reads new support emails, drafts a reply from what you know about my business, and asks me before sending" },
  // Finance
  { key: "invoices", job: "finance", kind: "app", recipe: "invoices", title: "Invoices to collect",
    does: "An app for what you are owed, the late ones first, with a reminder drafted when one is late.",
    apps: [GMAIL], ask: "Chase my unpaid invoices" },
  { key: "revenue-week", job: "finance", kind: "normal", title: "Weekly revenue summary",
    does: "Every Monday, reads last week in Stripe and emails you the totals and what changed.",
    apps: [STRIPE, GMAIL], ask: "Set up an AI agent that reads last week's payments in Stripe every Monday at 9:00 and emails me the totals and what changed" },
  { key: "payments-log", job: "finance", kind: "automation", title: "Log every payment",
    does: "Each new Stripe payment becomes a row in your Google Sheet.",
    apps: [STRIPE, SHEETS], ask: "Set up an automation: every new Stripe payment is added as a row to my Google Sheet with the customer, amount and date" },
  // Ops
  { key: "prices", job: "ops", kind: "browser", title: "Watch competitor prices",
    does: "Checks your competitors' pricing pages every morning and tells you what changed.",
    apps: [], ask: "Set up a browser agent that checks my competitors' pricing pages every day at 9:00 and tells me when a price changes",
    start: { order: 3, needs: "No app needed", gets: "a browser agent, every morning", icon: "tag" } },
  { key: "orders-log", job: "ops", kind: "automation", title: "New orders to your sheet",
    does: "Each new Shopify order is added to your Google Sheet with its items and total.",
    apps: [SHOPIFY, SHEETS], ask: "Set up an automation: every new Shopify order is added as a row to my Google Sheet with its items and total" },
  // Personal
  { key: "email", job: "personal", kind: "normal", title: "Morning email, replies drafted",
    does: "Goes through your unread email every morning and drafts the replies for you to check.",
    apps: [GMAIL], ask: "Go through my unread email now, then every weekday at 8:00, and draft replies",
    start: { order: 1, needs: "Gmail or Outlook", gets: "now, then every morning", icon: "mail" } },
  { key: "tomorrow", job: "personal", kind: "normal", title: "Tomorrow, in one message",
    does: "Each evening, sends you tomorrow's meetings from your calendar in Slack.",
    apps: [CALENDAR, SLACK], ask: "Set up an AI agent that sends me tomorrow's meetings from Google Calendar in Slack every day at 18:00" },
  { key: "website", job: "personal", kind: "once", title: "What could you take off my plate?",
    does: `${CHIEF} reads your website and says which work it would hand to agents first.`,
    apps: [], ask: "Read my website and tell me what you would take off my plate",
    start: { order: 2, needs: "No app needed", gets: "an answer now", icon: "globe" } },
]

/** What Chief gets when a template is tapped: the ask, and (for anything that keeps running) to fit it to the business first. */
export const message = (t: Template) => t.kind === "once" ? t.ask : `${t.ask}. Fit it to my business.`

/** A fresh Captain chat with the playbook's ask in the box (a URL never sends, 21 Nov). A tap sends it at once through
 *  Captain's `startChief` instead (client.tsx). */
export const startPath = (t: Template) => `/chief/new?draft=${encodeURIComponent(message(t))}`

/** Onboarding's "Start here" starts, in its own shape (`Start` in onboarding/starts.ts), so it reads them from here. */
export const STARTS = TEMPLATES.filter(t => t.start).sort((a, b) => a.start!.order - b.start!.order).map(t => ({ key: t.key, ask: t.ask, needs: t.start!.needs, gets: t.start!.gets, icon: t.start!.icon, ...(t.kind === "app" ? { kind: "app" } : {}) }))
