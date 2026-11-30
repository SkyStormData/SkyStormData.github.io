# Chatty-01 Node backend

This standalone Express service provides NWS alert and SPC outlook context to Chatty and keeps the OpenAI API key on the server. It is separate from the existing Python service in `backend/server.py`.

## Run locally

```sh
cd backend/skystorm-chatty-backend
cp .env.example .env
# Edit .env: set OPENAI_API_KEY and a real contact in NWS_USER_AGENT.
npm install
npm start
```

The API listens on port 3000 by default. Check `GET /api/chatty/health`; submit questions to `POST /api/chatty/ask` with JSON such as `{"question":"What active NWS alerts are in the coverage area?"}`. `GET /api/chatty/snapshot` returns the current feed snapshot.

Never commit `.env` or expose `OPENAI_API_KEY` in browser code. Configure `CORS_ORIGINS` to the exact deployed website origin(s). The public website uses same-origin `/api/chatty/ask` by default; when the API is hosted separately, set `window.SKYSTORM_CHAT_API_BASE` to its HTTPS origin before `chatty-api.js` loads. For example: `window.SKYSTORM_CHAT_API_BASE = 'https://api.example.com'`.

The backend applies a basic per-IP request limit to the AI endpoint. For public production deployment, also configure platform-level abuse protection, monitoring, and an appropriate request budget. NWS/SPC feed availability is not guaranteed; responses identify unavailable feeds and should not replace official alerts.
