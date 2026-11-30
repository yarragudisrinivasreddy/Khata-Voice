# Khata Voice

A voice-first udhaar (credit) ledger for kirana shops. Say "Ramesh ki 250 baki" and it is written down. When the shop is too loud, mouth the words silently and the phone reads your lips. Customers can answer with a gesture instead of speaking.

Built for the Scaler x Wispr Flow "India Runs on Voice" hackathon. Theme: Livelihoods and small business.

## Run it

```
docker compose up --build
```

Open http://localhost:3000. No keys needed. Without a microphone, use the sample chips or the typed box on the main screen.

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

- Browser speech recognition needs internet. Only lip reading and gestures run fully on-device.
- Lip reading is speaker-dependent and closed-vocabulary (names, digits, a few commands). It needs a short teaching step, and moustaches or poor light reduce accuracy.
- Number words are only partly parsed; digits are the reliable path.
- Head shake is experimental, off by default, cancel only, and only while a confirm card is open. Thresholds are untuned on real faces; the Indian head wobble is filtered by requiring large yaw swings with low roll.
- Names typed or spoken in native script are treated as new customers.
- Data lives in the browser (localStorage). Video is never stored or sent anywhere.
- MediaPipe model files are downloaded at Docker build time; if that fails the app falls back to Google's CDN, and without internet only the camera features turn off.
- The Wispr Flow proxy is untested against the live API (no key during the build).

## Layout

- `server.js`: zero-dependency Node server, `/healthz`, `/api/config`, `/api/transcribe`
- `public/js/parser.js`, `ledger.js`: language parsing and ledger logic
- `public/js/lipmatch.js`, `composer.js`, `gestures.js`, `vision.js`: lips and gestures
- `public/js/app.js`: wires it together
- `test/`: node:test suites
