# Chatty-01 standalone weather research desk

This standalone Node.js app serves the supplied Chatty desk UI and provides `/api/chat` using live NWS alerts, SPC outlook attributes, and the OpenAI Responses API. It is intentionally kept separate from the existing static GitHub Pages homepage and Python backend.

## Run locally

Requires Node.js 18 or newer.

```sh
cd backend/chatty-standalone
cp .env.example .env
# Edit .env and set OPENAI_API_KEY and NWS_CONTACT.
npm start
```

Open `http://localhost:3000`. The health check is at `/health`. To use the original Chatty image, place a PNG named `chatty-01.png` beside `server.cjs`; alternatively set `CHATTY_IMAGE` to an externally hosted HTTPS image URL. The built-in fallback appears if the image is not installed.

Keep `.env` private and never put `OPENAI_API_KEY` in browser code. Configure deployment secrets in the hosting provider. Configure a real contact in `NWS_CONTACT` for NWS requests. The server applies a simple per-IP in-memory chat limit; configure platform-level abuse protection and cost controls before public deployment. Feed failures are reported as unavailable; they must not be interpreted as no risk. Always follow official NWS alerts and local emergency instructions.
