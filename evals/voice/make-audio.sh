#!/bin/bash
# Real speech for the on-device words check (P156/D385): macOS voices say fixed sentences, converted to 16 kHz mono wav (what Whisper reads).
# Usage: evals/voice/make-audio.sh <out dir>   (macOS only: say, ffmpeg)
set -e
out="${1:-/tmp/voice-audio}"; mkdir -p "$out"
mk() { say -v "$1" -o "$out/$2.aiff" "$3" && ffmpeg -loglevel error -y -i "$out/$2.aiff" -ar 16000 -ac 1 "$out/$2.wav" && rm "$out/$2.aiff"; echo "$3" > "$out/$2.txt"; }
mk Aman  en  "Remind me to send the invoice to Priya tomorrow morning."
mk Lekha hi  "कल सुबह प्रिया को इनवॉइस भेजने की याद दिलाओ।"
mk Lekha hing "कल सुबह Priya को invoice भेजने का reminder लगाओ।"
mk Tara  en2 "Add a new lead called Rahul Sharma from Mumbai to my sheet."
mk Rishi en3 "Every Monday at nine, email me a summary of unpaid invoices."
mk Aman  en4 "Create a task to call the bank about the wire transfer."
mk Tara  en5 "Show me last month's revenue as a chart."
mk Rishi en6 "Pause the invoice reminders until Friday."
mk Lekha hing2 "आज शाम को Rahul को email भेजो।"
mk Lekha hing3 "मेरी sheet में नया lead add करो।"
ls -la "$out"/*.wav
