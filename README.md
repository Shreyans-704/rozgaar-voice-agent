<p align="center"><img src="docs/logo.svg" alt="Rozgaar Voice Enquiry Agent logo" width="120"></p>

<h1 align="center">Rozgaar Voice Enquiry Agent</h1>

**A Hindi / Hinglish voice agent that takes an overseas-job enquiry call and turns it into a callback-ready lead — without ever promising a job, a visa, a salary, or a fee.**

**Live demo:** https://rozgaar-voice-agent.vercel.app/
Open it in Chrome, press **Start call**, and speak. No sign-up, no API key, no phone number.

![Rozgaar Voice Enquiry Agent — completed call with lead card](docs/screenshot.png)

---

## The problem

Overseas manpower recruitment consultancies in India get a steady stream of enquiry calls. Every call repeats the same seven questions — name, mobile number, which country, what work, how much experience, passport ready or not, and when to call back. Details get misheard, written down wrong, or lost entirely.

Worse, callers ask the dangerous questions on the very first call: *"Salary kitna milega? Visa pakka hai kya? Fees kitni hai?"* A careless answer on a recorded call becomes a promise the consultancy never meant to make. In this industry, that is a trust and compliance problem, not just a sales problem.

Rozgaar is a white-label voice enquiry line any consultancy can run under its own name. It holds the spoken conversation in Hindi/Hinglish, collects and validates every lead field, refuses to promise anything it should not, records sensitive questions word-for-word for a human, and produces a structured lead card plus a WhatsApp-ready summary for the team.

## What it does

- **Speaks and listens in Hindi / Hinglish** (English mode included), with auto-listen so the conversation flows like a real call instead of button-pressing.
- **Collects seven fields:** name, mobile number, country of interest, job type (with the specific trade retained, e.g. *Construction (welder)*), experience, passport status, and preferred callback time (normalized, e.g. *"shaam ko 7 baje"* → **7:00 PM (evening)**).
- **Parses spoken phone numbers** in digits and in words — English, Hinglish, and Devanagari (`"nau aath saat chhe…"` → `9876…`) — strips `+91`/`0` prefixes, and validates a 10-digit Indian mobile.
- **Guardrail:** salary, fee, visa/job-guarantee, and timeline questions are intercepted at any point in the call. The agent declines to promise, notes the exact question, flags **human callback needed**, and returns to the current question.
- **Bounded retries:** after two failed attempts at a field, it flags the field *"confirm on callback"* and moves on. A caller is never trapped in a loop.
- **Readback confirmation:** the agent reads the full lead back and asks the caller to confirm before finishing.
- **Useful output:** live lead card with completeness progress, copy-ready WhatsApp summary, JSON download, and saved leads with timestamps and callback flags.
- **White-label:** type any consultancy name and the greeting and lead summary use it. Leave it blank for a generic enquiry line.
- **Fallbacks everywhere:** typed answers if there is no microphone, demo-answer buttons for testing, and auto-listen that switches itself off if mic permission is denied instead of retrying.

## How it works

There is **no paid API and no LLM in the loop**. Two browser APIs handle voice; deterministic code handles the thinking.

```mermaid
flowchart LR
    A[Caller speaks<br/>Hindi / Hinglish] --> B[Web Speech API<br/>SpeechRecognition hi-IN / en-IN]
    B --> C[logic.js<br/>deterministic state machine]
    C -->|guardrail hit| D[Note question +<br/>human callback flag]
    C --> E[Validated lead fields]
    C --> F[speechSynthesis hi-IN<br/>agent replies in voice]
    E --> G[Lead card + WhatsApp summary + JSON]
```

| Layer | Technology | Notes |
|---|---|---|
| Speech-to-text | Web Speech API `SpeechRecognition` | Chrome; `hi-IN` default, `en-IN` selectable |
| Text-to-speech | Web Speech API `speechSynthesis` | Picks a Hindi voice from the device when available |
| Conversation + validation | `logic.js` — plain JavaScript state machine | No DOM, no network; runs under `node --test` unchanged |
| UI | `index.html` + `styles.css` + `app.js` | Voice layer and rendering only; all decisions live in `logic.js` |
| Hosting | Vercel (static) | Four files, no backend, no database |
| Storage | Browser `localStorage` | Saved leads stay on the device |

### Why a state machine instead of an LLM?

A model is good at conversation and bad at being the source of truth for a phone number. Lead capture is a validation problem: the number must be exactly right, the passport answer must not flip on a negation, and the salary question must *never* be answered with a promise. Those guarantees belong in code, not in a prompt.

The natural upgrade is an LLM for open-ended questions *inside* the same guardrail — the state machine keeps owning the fields, the model only handles what falls outside the script. That is first on the roadmap below.

## Run it locally

No build step, no dependencies, no API key.

```bash
git clone https://github.com/Shreyans-704/rozgaar-voice-agent.git
cd rozgaar-voice-agent
python3 -m http.server 8000
# open http://localhost:8000 in Chrome
```

Speech recognition requires Chrome (or another Chromium browser with the Web Speech API) and an internet connection. Everything else — typing, demo answers, lead card, export — works anywhere.

## Tests

```bash
npm test   # node --test test/logic.test.js
```

Eight tests cover the happy path, spoken digit-word parsing, bounded retries, the salary/visa guardrail, fresher and no-passport answers, WhatsApp summary flags, configurable business name, and callback-time normalization.

## Project structure

```
rozgaar-voice-agent/
├── index.html              # page structure
├── styles.css              # UI styling
├── logic.js                # conversation state machine, extraction, guardrail
├── app.js                  # voice layer (STT/TTS) and rendering
├── test/
│   └── logic.test.js       # node --test suite for logic.js
├── docs/
│   └── screenshot.png      # completed-call screenshot
└── SUBMISSION_NOTE_DRAFT.md
```

## Design decisions

1. **Deterministic field collection.** Every lead field is extracted and validated by code. The agent cannot hallucinate a phone number because no model is involved in producing one.
2. **Guardrail in code, not in a prompt.** Sensitive-question detection runs before the flow logic at every step, so there is no conversational path around it.
3. **Bounded retries with honest flags.** Two attempts, then *"confirm on callback."* An incomplete-but-flagged lead is worth more than a caller who hangs up.
4. **Negation before affirmation.** *"Passport nahi bana"* contains *"bana"* — checking yes-words first reads it as yes. The extractor checks negation first. (This bug was caught in testing; see below.)
5. **Specificity is retained.** The lead stores *Construction (welder)*, not just *Construction* — the trade is what the callback team actually needs.
6. **White-label by configuration.** Business name is a form field, not a code change, so any consultancy can deploy it as-is.

## What broke while building (honest list)

- **Spoken phone numbers** arrive as a mix of digits, English digit words, and Hinglish digit words depending on how the caller speaks. Fixed by parsing all three forms in order, including Devanagari digits.
- **"Passport nahi bana" was read as yes** because it contains "bana". Fixed by checking negation before affirmation.
- **Chrome ends recognition after a pause**, so a caller thinking mid-number can get cut off. Mitigated by the prompt ("dheere dheere boliye"), auto-listen, and the type fallback. A production deployment needs streaming STT with proper endpointing and barge-in.
- **Auto-listen retry loop:** when mic permission was denied, auto-listen kept retrying and spammed an error banner. It now disables itself on denial and says so once, calmly.
- **Hindi TTS quality varies by device.** On machines without a Hindi voice the agent sounds robotic. Acceptable for a browser demo; a client line needs a proper TTS provider.
- **Job specificity was lost** in the first version (welder → Construction). The specific trade is now retained alongside the category.

## Deliberately left out

- **Real telephony.** No phone number bought; this is a browser demo of the conversation and lead logic.
- **LLM free-form chat.** The flow is a qualification script by design (see above).
- **CRM / WhatsApp API sending.** The agent produces a copy-ready summary and JSON instead of pretending to integrate.
- **Punjabi.** Likely the most-used language for this caller base in Punjab, but Chrome's recognition quality for it was too poor to ship honestly. It is the top roadmap item with a better STT provider.

## Scaling to 1,000 callers

The state machine and guardrail carry over unchanged — they are the product. Around them: a telephony provider with streaming STT/TTS and barge-in, a call queue with human handoff, recording with consent, leads written to a CRM with deduplication on phone number, per-language prompt packs (Punjabi first), and a failure dashboard — which step loses callers, which questions trigger the guardrail most, and where recognition confidence is lowest.

## Roadmap

- [ ] Punjabi support with a stronger speech provider
- [ ] LLM handling for open questions, inside the existing guardrail
- [ ] WhatsApp delivery of leads to the consultancy team
- [ ] Callback outcome loop — did the human call, what was wrong in the lead — so extraction rules improve from real failures
- [ ] Telephony deployment (inbound number + streaming voice)

## Author

Built by [Shreyans Jaiswal](https://github.com/Shreyans-704) — final-year B.Tech IT, NIT Jalandhar.
The use case comes from doing digital marketing and AI automation work for a manpower recruitment client and watching the same enquiry-call pattern repeat; the tool itself is deliberately generic so any consultancy can use it.
