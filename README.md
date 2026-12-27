<div align="center">

# 50agents

### An open-source AI crew that runs your business in the apps you already use.

Tell **Captain** what you need. It builds the AI agents, automations, browser agents and apps that do the work,<br>
and anything that sends, spends or changes access waits for **one tap from you**.

[![CI](https://github.com/50agents/50agents/actions/workflows/ci.yml/badge.svg)](https://github.com/50agents/50agents/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/50agents/50agents?style=flat&logo=github)](https://github.com/50agents/50agents/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen)](CONTRIBUTING.md)
[![Good first issues](https://img.shields.io/github/issues/50agents/50agents/good%20first%20issue?label=good%20first%20issues&color=7057ff)](https://github.com/50agents/50agents/labels/good%20first%20issue)

[**Website**](https://50agents.com) · [**Quick start**](#-run-it-in-5-minutes) · [**Features**](#-whats-inside) · [**Playbooks**](#-ready-made-playbooks) · [**Contribute**](#-contribute) · [**Discussions**](https://github.com/50agents/50agents/discussions)

<img src="docs/media/home.png" alt="50agents Home: ask Captain for anything" width="860" />

<!-- Demo GIF (docs/media/demo.gif, see docs/media/README.md) replaces the image above once recorded. -->

</div>

---

Most AI agents can talk. **50agents' crew can act**: read your CRM, send the email, update the sheet, chase the invoice, fill the portal. It works in **2,700+ apps** from day one.

```text
You:      "When a new lead comes into HubSpot, look them up and draft a reply in Gmail."
Captain:  Here's the plan: an AI agent that watches HubSpot, researches the company on the web,
          and drafts the email. Sending waits for your tap.  [Approve]  [Change]
```

## 🔓 What's open, and what runs on viaSocket

50agents is open source, but it is **not standalone**: it needs a [viaSocket](https://viasocket.com) account (free plan: 100K tasks a month) to do any real work. Here is the split, so there are no surprises:

| Open source, runs on your server (this repo, Apache-2.0) | Runs on viaSocket, under your own account |
|---|---|
| The whole app: Captain's chat, screens, Needs you, autonomy rules, Care, Activity, Usage, App builder | The AI models Captain and your agents talk to (with tool calling, web search, a browser) |
| Sign-in, teams and roles, workspaces | The 2,700+ app integrations and your connected accounts (OAuth tokens live there) |
| Your data: SQLite files in one folder on your server | Running automations and app actions, and the agents' memory |
| Every approval decision and limit: nothing sends, spends or grants access without your rule or your tap | |

So "self-host" means you host the app and its data; the AI and app connections are viaSocket's service, billed (past the free plan) to your viaSocket account. viaSocket is a hosted service, not part of this repo, and swapping it for another backend is not supported today.

## 📸 Screenshots

<table>
<tr>
<td width="50%"><img src="docs/media/home.png" alt="Home: tell Captain what you need, or start from one thing" /></td>
<td width="50%"><img src="docs/media/playbooks.png" alt="Playbooks: ready-made agents, automations and apps" /></td>
</tr>
<tr>
<td><img src="docs/media/autonomy.png" alt="Autonomy: what each agent may do without asking you" /></td>
<td><img src="docs/media/usage.png" alt="Usage: what the work costs, with limits per agent" /></td>
</tr>
</table>

## ✨ What's inside

<table>
<tr>
<td width="50%" valign="top">

**🧭 Captain**<br>
The main AI and its chat. It answers, does one-off tasks straight away, connects a missing app right in the chat, and builds agents and apps from a plan you approve. Type, talk or attach a file.

</td>
<td width="50%" valign="top">

**🤖 Four kinds of agent**<br>
**AI agents** use judgement each run. **Automations** run the same steps every time, with AI only where needed. **Browser agents** work websites with no app. **Apps** give you records and screens, run by a crew.

</td>
</tr>
<tr>
<td valign="top">

**✋ Needs you**<br>
Every decision only a person should make, one tap each, on its own screen, on Home and in the chat it came from. Sending outside, spending money and giving access ask first by default.

</td>
<td valign="top">

**🎚️ Autonomy you set**<br>
Per agent, Captain included: reading always runs alone; changing, deleting, sending, spending and access each ask until you let that agent do it alone.

</td>
</tr>
<tr>
<td valign="top">

**🩺 Care**<br>
A crew that keeps every agent running: finds expired connections and failed runs, fixes them with a test and Undo, or asks you. You set its rules.

</td>
<td valign="top">

**🧠 Memory**<br>
What the workspace and each agent know, kept between runs. See it, correct it, make it forget.

</td>
</tr>
<tr>
<td valign="top">

**🧱 App builder**<br>
Records, boards, numbers, forms and charts from a widget kit, built by Captain from playbooks and run by agents. The same widgets make every chat rich: choices, plans, tables, previews.

</td>
<td valign="top">

**📜 Activity and Tasks**<br>
Everything done, by whom, in which app, with receipts. One-off and scheduled work in your connected apps.

</td>
</tr>
<tr>
<td valign="top">

**📊 Usage and limits**<br>
Who spent what, month by month, every charge with a CSV. Spending limits per agent and a breaker on automatic spend.

</td>
<td valign="top">

**👥 Teams, phone first**<br>
Owner, Admin and Member roles. Password sign-in or your own 36Blocks block. Built for a phone first, then desktop, with push notifications.

</td>
</tr>
</table>

## 🔄 How it works

```mermaid
flowchart LR
    You([You]) -- "one message" --> Captain
    Captain -- "a plan to approve" --> You
    Captain -- builds --> Crew["AI agents · automations<br/>browser agents · apps"]
    Crew -- "acts through" --> VS["viaSocket<br/>AI · tools · memory"]
    VS --> Apps[("2,700+ apps<br/>Gmail, Slack, HubSpot,<br/>Sheets, Stripe, ...")]
    Crew -. "sends, spends, access" .-> Needs{{"Needs you<br/>one tap"}}
    Needs -. approved .-> Crew
    Care["Care crew"] -. "watches and fixes" .-> Crew
```

## 📚 Ready-made playbooks

Start from one of these, or just describe what you need.

| Job | Playbooks |
|---|---|
| **Sales** | Track leads and follow up · Follow up quiet deals · New lead to your sheet and Slack |
| **Support** | Customer requests desk · Draft replies to support email |
| **Finance** | Invoices to collect · Weekly revenue summary · Log every payment |
| **Ops** | Watch competitor prices · New orders to your sheet |
| **Personal** | Morning email, replies drafted · Tomorrow, in one message · What could you take off my plate? |

<details>
<summary><b>More things people build with it</b></summary>

| Use case | What it does | Apps it uses |
|---|---|---|
| **Sales follow-up** | A new lead lands in the CRM: research the company on the web, draft a reply, wait for one tap to send | HubSpot or Pipedrive, web search, Gmail |
| **Inbox triage** | Label and summarise support mail, route each one to the right person or ticket | Gmail or Outlook, Slack, Zendesk or Freshdesk |
| **Invoice chaser** | Find overdue invoices, send polite reminders, post a weekly summary | QuickBooks, Xero or Zoho Books, Gmail, Slack |
| **Daily business report** | Numbers from a few places, posted every morning | Google Sheets, Stripe, a database, Slack |
| **CRM hygiene** | Flag duplicates, missing fields and stale deals for you to fix in one tap | HubSpot or Salesforce |
| **Hiring pipeline app** | Candidates, stages and interview notes as records and screens; agents schedule and remind | Google Calendar, Gmail |
| **Inventory tracker app** | Stock records, low-stock alerts, reorder drafts | Sheets or Airtable, Gmail |
| **Browser agent** | Fill a portal, download a report or check a price on a site with no API | Any website |

</details>

## 🚀 Run it in 5 minutes

You need Docker or Node 24+, and a free [viaSocket](https://viasocket.com) account: that is where your crew's app connections and AI run. The free plan includes 100K tasks a month, plenty to get going.

**1. Get the code**

```bash
git clone https://github.com/50agents/50agents.git
cd 50agents
cp .env.example .env
```

**2. Add your three keys**

Log in to viaSocket, copy these three values from your project and paste them into `.env`:

```bash
VIASOCKET_ORG_ID=12345              # your organization's id
VIASOCKET_PROJECT_ID=projXXXXXXXX   # your project's id
VIASOCKET_EMBED_SECRET=...          # says "not created yet"? create it there, then copy it
```

Keep the secret to yourself: it stays in `.env`, which git ignores. (Prefer a shortcut? `npx viasocket-apps setup --new` signs you in and writes all three for you.)

**3a. With Docker** (a server, or your own computer)

Add `OWNER_EMAIL` and `OWNER_PASSWORD` (10+ characters) to `.env`, then:

```bash
docker compose up -d               # pulls the ready-made image from ghcr.io/50agents/50agents
```

Or skip the clone: put the keys above in a `.env` file, then `docker run -d -p 5300:5300 --env-file .env -v 50agents-data:/data ghcr.io/50agents/50agents:latest`. To build the image from your own checkout instead, use `docker compose up -d --build`.

Open http://localhost:5300 and sign in. Add your team on Settings › Team.

**3b. Or with Node, for development**

```bash
npm install
npm run dev                        # open http://localhost:5301, no sign-in on your own computer
```

<details>
<summary><b>Putting it on a server</b></summary>

AI agents' tools need a public address that viaSocket can call back. Put 50agents behind a reverse proxy with https, set `PUBLIC_URL=https://agents.example.com` and `TRUST_PROXY=1`. Sign-in is on by default in Docker (`AUTH_MODE=password`); the server refuses to start open to the internet. Backups are one folder. Everything is in [docs/self-hosting.md](docs/self-hosting.md).

</details>

## 🆚 Self-host or Cloud

| | Self-host (this repo) | 50agents Cloud |
|---|---|---|
| Price | Free, Apache-2.0. Your crew's work runs on your own viaSocket account (free up to 100K tasks a month) | Plans with credits included |
| Setup | Your server, your viaSocket keys | None: sign up and start |
| Sign-in | Email and password, or your own 36Blocks block | Built in, a workspace per business |
| Data | Stays on your server (SQLite in one folder) | Hosted for you |
| Updates and support | `docker compose pull`, or `git pull`; community | Automatic, from the team |

## 🏗️ How it's built

Vite, React 19, Tailwind 4 and shadcn/ui on the screens; Hono on the server; `node:sqlite` for data; the [`viasocket-apps`](https://github.com/Walkover-Web-Solution/viasocket-apps) SDK for every AI call, app action, connection and memory. Every feature is one folder in `src/features/` that the server and the screens find by themselves, so adding one touches no shared file.

| Read this | For |
|---|---|
| [docs/architecture.md](docs/architecture.md) | The parts, and how a message flows through viaSocket and back |
| [docs/self-hosting.md](docs/self-hosting.md) | Every setting, sign-in, Docker, backups |
| [CLAUDE.md](CLAUDE.md) | The rules and contracts. Built to be worked on with AI coding tools: every feature has its own `CLAUDE.md` |
| `CODEMAP.md` | Every file, export, route and table, generated on each commit |

<details>
<summary><b>FAQ</b></summary>

**Is it really free?**
Yes, Apache-2.0. Run it, change it, host it for your customers. What your crew does in apps and AI runs on your own viaSocket account, and its free plan includes 100K tasks a month.

**Do I have to write integrations?**
No. Every app viaSocket supports is available to every agent. Connect an app once and Captain can use it.

**Can an agent do something I didn't approve?**
Only what you let it. Reading runs alone; changing, deleting, sending, spending and access each ask first until you turn that on for that agent. Spending limits and a breaker on automatic spend sit on top.

**Where is my data?**
On your server, in SQLite files in one folder. Connections and memory live in your own viaSocket account.

**Which AI model does it use?**
The models viaSocket offers, with tool calling, web search and a browser. Nothing to set up on your side.

</details>

## 🤝 Contribute

Issues and pull requests are welcome, and new playbooks (ready-made agents and apps) especially. Start with a [good first issue](https://github.com/50agents/50agents/labels/good%20first%20issue) or say hello in [Discussions](https://github.com/50agents/50agents/discussions).

```bash
npm run typecheck && npm test && npx -y viasocket-apps check src    # all three clean before a PR
```

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the rest. Security problems: please report them privately ([SECURITY.md](SECURITY.md)).

<!-- Contributor and star-history charts: turn these back on once there is something to show.

### 🏆 Top contributors

<a href="https://github.com/50agents/50agents/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=50agents/50agents&max=24&columns=12" alt="Top contributors to 50agents" />
</a>

### 📈 Star history

<a href="https://star-history.com/#50agents/50agents&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=50agents/50agents&type=Date&theme=dark" />
    <img alt="Star history of 50agents" src="https://api.star-history.com/svg?repos=50agents/50agents&type=Date" />
  </picture>
</a>

-->

If 50agents saves you a few hours, a ⭐ helps others find it.

## 📄 License

[Apache License 2.0](LICENSE). The names 50agents and viaSocket and their logos are not covered by the license: see [TRADEMARK.md](TRADEMARK.md).


When reporting a setup problem, include your deployment method, the version you are running, and the relevant log lines with secrets removed. This helps maintainers reproduce the issue more quickly.

