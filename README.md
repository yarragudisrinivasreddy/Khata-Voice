# Khata Voice

A voice-first udhaar (credit) ledger agent for kirana shops. Say "Ramesh khata 2 kilo rice, 1 oil packet"; Gemini understands it, plain code prices and checks it, and it is written only after a yes. When the shop is too loud, mouth the words and the phone reads your lips. Customers can answer with a gesture.

The voice, lip and gesture front end was first built by me for the Scaler x Wispr Flow "India Runs on Voice" hackathon. For "Build with Google Gemini" (PS 02, Voice-Driven Agentic Workflow Automation) this adds the ADK agent, itemised billing, shop rules, stock, WhatsApp receipts, supplier reorder drafts, a cloud audit trail and a measured accuracy test.

## Agent design

```
speech/audio -> Gemini (ADK LlmAgent) -> one proposal tool -> deterministic core -> confirm (voice, lips, tap, gesture) -> ledger
                                                                                          \-> Firestore audit, WhatsApp receipt, reorder draft
```

- Tools: `propose_entry`, `propose_bill`, `get_balance`, `daily_summary`, `draft_reorder`, `ask_shopkeeper`. None can write.
- Prices, balances and rules (credit limit, repeat entry, large amount, short stock) are computed in `public/js/billing.js`. A flagged entry needs a second confirmation.
- Each proposal can be approved once, by the shop that created it, within 10 minutes.
- The ledger lives on the phone (offline-first). Firestore holds proposals and approved transactions.
- Without cloud access, a rule-based parser handles typed entries and bills; lips and gestures run on the device.
- With the Gemini engine, the recording (or typed text) plus customer names, balances, recent entries and stock are sent to the server. Video never leaves the phone.

## Run it

```
docker compose up --build
```

Open http://localhost:3000. No keys needed (set `GOOGLE_API_KEY` to try the agent locally). Without a microphone, use the sample chips or the typed box on the main screen.

Without Docker: `npm ci && npm start`, then open http://localhost:3000. Tests: `npm test`.

## What it does

- **Voice entry** in Telugu, Hindi or English (Latin or native script). Credit, payment, balance, today's summary, undo.
- **Confirm before saving.** Every entry is read back. Say yes or no, tap, or use a gesture. Amounts above ₹5,000 need a second confirmation. Misheard or similar names open a picker. New names are confirmed before a customer is created.
- **Silent mode (lips).** On-device MediaPipe Face Landmarker. You teach it your own customer names and digits (3 samples each), then mouth `<customer> <digits> add` and `yes` to confirm.
- **Customer gestures.** MediaPipe Gesture Recognizer. Thumbs up = yes, open palm = no, 1 to 3 fingers = pick an option. Held for 0.7 s to avoid accidents. Optional head shake = no (toggle under the camera).
- **Noise detection.** Low recognition confidence, speech errors or a high mic level show a banner suggesting silent mode.
- **Wispr Flow (optional).** Set `WISPR_API_KEY` and an engine selector appears; audio goes through the server proxy so the key never reaches the browser.

## Configuration

Copy `.env.example` to `.env` and set `WISPR_API_KEY` if you have one. Everything works without it.

## Honest limitations

- The catalogue and prices are a fixed sample list. Receipts and reorders open WhatsApp with the text filled in; a person picks the contact and sends.
- Lip and gesture accuracy depends on the speaker and light. Use "Accuracy test" to measure it.
- The credit limit and stock checks use the figures the phone sends; the public demo has no user login.

- Browser speech recognition needs internet. Only lip reading and gestures run fully on-device.
- Lip reading is speaker-dependent and closed-vocabulary (names, digits, a few commands). It needs a short teaching step, and moustaches or poor light reduce accuracy.
- Number words are only partly parsed; digits are the reliable path.
- Head shake is experimental, off by default, cancel only, and only while a confirm card is open. Thresholds are untuned on real faces; the Indian head wobble is filtered by requiring large yaw swings with low roll.
- Names typed or spoken in native script are treated as new customers.
- Data lives in the browser (localStorage). Video is never stored or sent anywhere.
- MediaPipe model files are downloaded at Docker build time; if that fails the app falls back to Google's CDN, and without internet only the camera features turn off.
- The Wispr Flow proxy is untested against the live API (no key during the build).

## Layout

- `server.js`: Node server, `/healthz`, `/api/config`, `/api/agent`, `/api/agent/approve`, `/api/transcribe`
- `agent/`: ADK agent, routes and validation, Firestore store
- `public/js/billing.js`, `shop.js`, `trials.js`: shop rules, shop UI, accuracy test
- `DEPLOY.md`: Cloud Run steps
- `public/js/parser.js`, `ledger.js`: language parsing and ledger logic
- `public/js/lipmatch.js`, `composer.js`, `gestures.js`, `vision.js`: lips and gestures
- `public/js/app.js`: wires it together
- `test/`: node:test suites
