# Chatty-01 Connected Weather Desk

This standalone Node.js 18+ application serves a full weather research desk and API. It collects NWS active alerts for the configured coverage states, NWS point/hourly forecast near Paoli, Indiana, SPC Day 1–8 outlook layers, and CPC 6–10 and 8–14 day outlook layers. The data refreshes every five minutes and can be manually refreshed. Chatty uses only the collected data for AI responses.

## Run locally

```sh
cd backend/chatty-standalone
cp .env.example .env
# Set OPENAI_API_KEY privately and replace NWS_CONTACT with a valid contact.
npm start
```

Open `http://localhost:3000`. The health check is `/health`; weather feeds are at `/api/outlooks`; manual refresh is `POST /api/refresh`; Chatty is `POST /api/chat`.

To show the original character image, put `chatty-01.png` beside `server.js`, or set `CHATTERY_IMAGE` to an image path on the server. Never commit `.env` or expose `OPENAI_API_KEY` in browser code.

Set `ALLOWED_ORIGIN` to comma-separated trusted website origins when cross-origin access is needed. Same-origin requests are permitted automatically. Configure a real NWS contact, secrets, HTTPS, platform-level rate limiting, and cost monitoring before public deployment. The in-memory per-IP limiter is basic and resets on restart. The SPC/CPC map services are not time-enabled; retrieved data may not represent the newest issued outlook, so verify product issue and valid periods before sharing conclusions. Follow official NWS warnings and emergency instructions.
