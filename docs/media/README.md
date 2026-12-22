# README visuals

The README shows these files. Record them on a real workspace with test data (agents and chats named `Test ...`, sends to your own address), at 1440×900, light theme.

| File | What it shows |
|---|---|
| `demo.gif` | 20–30 s, under 8 MB, ~860 px wide. One message to Captain ("When a new lead comes into HubSpot, look them up and draft a reply in Gmail") → the plan card → Approve → the agent appears → a Needs you item to approve the send. |
| `home.png` | Home: Captain's row, a couple of Needs you items, the crew. |
| `captain-plan.png` | A chat where Captain proposes a plan with Approve / Change. |
| `needs-you.png` | The Needs you screen with a send waiting for one tap. |
| `agents.png` | The agents list with recent runs. |

Make the GIF from a screen recording with, for example:

```bash
ffmpeg -i demo.mov -vf "fps=12,scale=860:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse" -loop 0 demo.gif
```
