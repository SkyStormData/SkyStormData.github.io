# Python FastAPI backend

Install with `pip install -r backend/requirements.txt` and start from the repository root with `uvicorn backend.server:app --host 0.0.0.0 --port 8000`. Configure secrets in the host environment (or copy `backend/.env.example` to `backend/.env` for local work). Never commit API keys.

Chatty endpoints:

- `GET /health` or `/api/chatty/health`
- `GET /api/chatty/snapshot`
- `POST /api/chatty/refresh`
- `POST /api/chatty/ask` with `{ "question": "..." }`
- `POST /api/chat` is an alias for the question endpoint.

The weather and Chatty routes do not require MongoDB. The legacy `/api/status` routes are enabled only when both `MONGO_URL` and `DB_NAME` are set. Configure `CORS_ORIGINS` to the exact browser origins that will call this server. Configure `NWS_USER_AGENT` with a contact that the NWS can use.

Feed data is cached for five minutes. SPC/CPC map services are not time-enabled, so retrieval time does not establish product issue time or valid period. Unavailable feeds must not be interpreted as no risk. Chatty is informational; follow official NWS alerts and local emergency instructions.
