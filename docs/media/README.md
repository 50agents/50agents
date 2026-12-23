# README visuals

The README shows these files. Record them on a real workspace with test data (agents and chats named `Test ...`, sends to your own address), at 1440×900, light theme.

| File | What it shows |
|---|---|
| `demo.gif` (to do) | 20–30 s, under 8 MB, ~860 px wide. One message to Captain ("When a new lead comes into HubSpot, look them up and draft a reply in Gmail") → the plan card → Approve → the agent appears → a Needs you item to approve the send. |
| `home.png` | Home with the Captain box and "Start with one thing" (also the hero image until `demo.gif` exists). |
| `playbooks.png` | The Playbooks screen. |
| `autonomy.png` | Settings › Autonomy with Captain's panel open. |
| `usage.png` | Settings › Usage. |

The four PNGs were taken from a fresh local run (`npm run dev`, no data) at 1440×900, 2× scale. `demo.gif` is not recorded yet: it needs a real viaSocket account. Until it exists the README shows `home.png` at the top.

Make the GIF from a screen recording with, for example:

```bash
ffmpeg -i demo.mov -vf "fps=12,scale=860:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse" -loop 0 demo.gif
```
