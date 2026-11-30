"""SkyStorm Data API: status checks plus Chatty-01 weather research routes."""

from __future__ import annotations

import asyncio
import logging
import os
import uuid
from datetime import datetime, timezone
from typing import Any

import requests
from dotenv import load_dotenv
from fastapi import APIRouter, FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from starlette.middleware.cors import CORSMiddleware

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(ROOT_DIR, ".env"))

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logger = logging.getLogger("skystorm.api")

# MongoDB is optional for the weather and Chatty APIs. Existing status-check
# routes remain available when MONGO_URL and DB_NAME are configured.
mongo_client = None
db = None
mongo_url = os.getenv("MONGO_URL")
db_name = os.getenv("DB_NAME")
if mongo_url and db_name:
    try:
        from motor.motor_asyncio import AsyncIOMotorClient

        mongo_client = AsyncIOMotorClient(mongo_url, serverSelectionTimeoutMS=5000)
        db = mongo_client[db_name]
    except Exception:
        logger.exception("MongoDB could not be initialized; status routes will return 503")

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-4.1-mini")
NWS_USER_AGENT = os.getenv(
    "NWS_USER_AGENT",
    "SkyStormData/1.0 (contact: update-this@example.com)",
)
SKYSTORM_LAT = float(os.getenv("SKYSTORM_LAT", "38.5567"))
SKYSTORM_LON = float(os.getenv("SKYSTORM_LON", "-86.4686"))
CACHE_SECONDS = max(60, int(os.getenv("WEATHER_CACHE_SECONDS", "300")))

COVERAGE_STATES = ["IN", "KY", "OH", "IL", "MO", "WV", "PA", "TN", "MS", "MD", "DE"]
SPC_SERVICE = (
    "https://mapservices.weather.noaa.gov/vector/rest/services/"
    "outlooks/SPC_wx_outlks/FeatureServer"
)
CPC_610_SERVICE = (
    "https://mapservices.weather.noaa.gov/vector/rest/services/"
    "outlooks/cpc_6_10_day_outlk/MapServer"
)
CPC_814_SERVICE = (
    "https://mapservices.weather.noaa.gov/vector/rest/services/"
    "outlooks/cpc_8_14_day_outlk/MapServer"
)
SOURCES = [
    {"name": "National Weather Service alerts", "url": "https://www.weather.gov/alerts"},
    {"name": "Storm Prediction Center outlooks", "url": "https://www.spc.noaa.gov/"},
    {
        "name": "Climate Prediction Center outlooks",
        "url": "https://www.cpc.ncep.noaa.gov/products/forecasts/extended_range_outlooks.shtml",
    },
]

app = FastAPI(title="SkyStorm Data API", version="1.0.0")
api_router = APIRouter(prefix="/api")

configured_origins = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS",
        "https://skystormdata.github.io,http://localhost:3000,http://127.0.0.1:3000",
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=configured_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


class StatusCheck(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    client_name: str
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class StatusCheckCreate(BaseModel):
    client_name: str = Field(min_length=1, max_length=200)


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)


class WeatherCache:
    def __init__(self) -> None:
        self.value: dict[str, Any] | None = None
        self.fetched_at: float = 0
        self.lock = asyncio.Lock()


weather_cache = WeatherCache()


def _get_json(url: str, *, geojson: bool = False) -> dict[str, Any]:
    accept = "application/geo+json, application/json" if geojson else "application/json"
    response = requests.get(
        url,
        headers={"User-Agent": NWS_USER_AGENT, "Accept": accept},
        timeout=15,
    )
    response.raise_for_status()
    return response.json()


async def get_json(url: str, *, geojson: bool = False) -> dict[str, Any]:
    return await asyncio.to_thread(_get_json, url, geojson=geojson)


def _arcgis_url(base: str, layer_id: int) -> str:
    from urllib.parse import urlencode

    query = urlencode(
        {
            "where": "1=1",
            "outFields": "*",
            "returnGeometry": "false",
            "returnExceededLimitFeatures": "true",
            "f": "json",
        }
    )
    return f"{base}/{layer_id}/query?{query}"


async def get_arcgis_layer(base: str, layer_id: int, label: str) -> dict[str, Any]:
    try:
        payload = await get_json(_arcgis_url(base, layer_id))
        if payload.get("error"):
            raise RuntimeError(payload["error"].get("message", "ArcGIS query error"))
        features = [feature.get("attributes", {}) for feature in payload.get("features", [])]
        return {
            "label": label,
            "layerId": layer_id,
            "status": "available",
            "featureCount": len(features),
            "exceededTransferLimit": bool(payload.get("exceededTransferLimit")),
            "features": features[:200],
        }
    except Exception as exc:
        logger.warning("Outlook layer %s unavailable: %s", label, exc)
        return {
            "label": label,
            "layerId": layer_id,
            "status": "unavailable",
            "featureCount": 0,
            "features": [],
            "error": str(exc),
        }


async def get_spc_outlooks() -> dict[str, Any]:
    definitions = [
        (1, "Day 1 categorical"), (3, "Day 1 tornado probability"),
        (5, "Day 1 hail probability"), (7, "Day 1 wind probability"),
        (9, "Day 2 categorical"), (11, "Day 2 tornado probability"),
        (13, "Day 2 hail probability"), (15, "Day 2 wind probability"),
        (17, "Day 3 categorical"), (19, "Day 3 severe probability"),
        (21, "Day 4 severe probability"), (22, "Day 5 severe probability"),
        (23, "Day 6 severe probability"), (24, "Day 7 severe probability"),
        (25, "Day 8 severe probability"),
    ]
    layers = await asyncio.gather(
        *(get_arcgis_layer(SPC_SERVICE, layer_id, label) for layer_id, label in definitions)
    )
    return {
        "source": "NOAA Storm Prediction Center",
        "sourceURL": "https://www.spc.noaa.gov/",
        "serviceURL": SPC_SERVICE,
        "retrievedAt": datetime.now(timezone.utc).isoformat(),
        "timeEnabled": False,
        "updateSchedule": {
            "day1": "01Z, 06Z, 13Z, 16:30Z, 20Z",
            "day2": "06Z, 17Z",
            "day3": "07:30Z, 19:30Z",
            "days4to8": "09Z",
        },
        "layers": layers,
        "note": (
            "The SPC feature service is not time-enabled. Retrieval does not establish "
            "that a feature is the latest issued outlook. Verify issue and valid attributes "
            "and the official SPC product before publishing."
        ),
    }


async def get_cpc_outlook(base: str, period: str) -> dict[str, Any]:
    layers = await asyncio.gather(
        get_arcgis_layer(base, 0, f"{period} temperature outlook"),
        get_arcgis_layer(base, 1, f"{period} precipitation outlook"),
    )
    return {
        "source": "NOAA Climate Prediction Center",
        "sourceURL": "https://www.cpc.ncep.noaa.gov/products/forecasts/extended_range_outlooks.shtml",
        "period": period,
        "retrievedAt": datetime.now(timezone.utc).isoformat(),
        "timeEnabled": False,
        "layers": layers,
        "note": (
            "The CPC map service is not time-enabled. Verify forecast dates and issue "
            "information in feature attributes and the official CPC product."
        ),
    }


async def get_nws_alerts() -> dict[str, Any]:
    async def state_alerts(state: str) -> tuple[str, list[dict[str, Any]]]:
        data = await get_json(f"https://api.weather.gov/alerts/active?area={state}", geojson=True)
        return state, data.get("features", [])

    results = await asyncio.gather(
        *(state_alerts(state) for state in COVERAGE_STATES), return_exceptions=True
    )
    by_id: dict[str, dict[str, Any]] = {}
    failed_states: list[str] = []
    for state, result in zip(COVERAGE_STATES, results):
        if isinstance(result, Exception):
            failed_states.append(state)
            logger.warning("NWS alert query failed for %s: %s", state, result)
            continue
        _, features = result
        for feature in features:
            props = feature.get("properties") or {}
            alert_id = feature.get("id") or props.get("id")
            if not alert_id or alert_id in by_id:
                continue
            by_id[alert_id] = {
                "id": alert_id,
                "event": props.get("event") or "NWS Alert",
                "headline": props.get("headline") or "",
                "description": (props.get("description") or "")[:1800],
                "instruction": props.get("instruction") or "",
                "severity": props.get("severity") or "Unknown",
                "urgency": props.get("urgency") or "Unknown",
                "certainty": props.get("certainty") or "Unknown",
                "area": props.get("areaDesc") or "Area not provided",
                "sender": props.get("senderName") or "National Weather Service",
                "sent": props.get("sent"),
                "effective": props.get("effective"),
                "onset": props.get("onset"),
                "expires": props.get("expires"),
                "status": props.get("status"),
                "messageType": props.get("messageType"),
                "source": "NWS",
            }
    return {
        "source": "National Weather Service",
        "sourceURL": "https://www.weather.gov/alerts",
        "retrievedAt": datetime.now(timezone.utc).isoformat(),
        "statesQueried": COVERAGE_STATES,
        "failedStates": failed_states,
        "alerts": list(by_id.values()),
    }


async def get_local_forecast() -> dict[str, Any]:
    try:
        point = await get_json(f"https://api.weather.gov/points/{SKYSTORM_LAT},{SKYSTORM_LON}")
        properties = point.get("properties") or {}
        forecast_url = properties.get("forecast")
        hourly_url = properties.get("forecastHourly")
        if not forecast_url:
            raise RuntimeError("NWS forecast URL was not supplied")
        forecast, hourly = await asyncio.gather(
            get_json(forecast_url),
            get_json(hourly_url) if hourly_url else asyncio.sleep(0, result=None),
        )
        return {
            "source": "National Weather Service",
            "location": "Paoli, Indiana reference area",
            "coordinates": {"latitude": SKYSTORM_LAT, "longitude": SKYSTORM_LON},
            "retrievedAt": datetime.now(timezone.utc).isoformat(),
            "forecast": (forecast.get("properties") or {}).get("periods", []),
            "hourly": ((hourly or {}).get("properties") or {}).get("periods", [])[:24],
        }
    except Exception as exc:
        logger.warning("Local NWS forecast unavailable: %s", exc)
        return {
            "source": "National Weather Service",
            "status": "unavailable",
            "error": str(exc),
            "retrievedAt": datetime.now(timezone.utc).isoformat(),
        }


async def collect_weather() -> dict[str, Any]:
    spc, cpc610, cpc814, nws, local = await asyncio.gather(
        get_spc_outlooks(),
        get_cpc_outlook(CPC_610_SERVICE, "6-10 day"),
        get_cpc_outlook(CPC_814_SERVICE, "8-14 day"),
        get_nws_alerts(),
        get_local_forecast(),
    )
    return {
        "product": "SkyStorm Data Connected Weather Feeds",
        "retrievedAt": datetime.now(timezone.utc).isoformat(),
        "spc": spc,
        "cpc610": cpc610,
        "cpc814": cpc814,
        "nws": nws,
        "local": local,
        "sources": SOURCES,
    }


async def refresh_weather(force: bool = False) -> dict[str, Any] | None:
    if weather_cache.lock.locked():
        return weather_cache.value
    age = asyncio.get_running_loop().time() - weather_cache.fetched_at if weather_cache.fetched_at else float("inf")
    if not force and weather_cache.value is not None and age < CACHE_SECONDS:
        return weather_cache.value
    async with weather_cache.lock:
        age = asyncio.get_running_loop().time() - weather_cache.fetched_at if weather_cache.fetched_at else float("inf")
        if not force and weather_cache.value is not None and age < CACHE_SECONDS:
            return weather_cache.value
        weather_cache.last_attempt = datetime.now(timezone.utc).isoformat()
        try:
            weather_cache.value = await collect_weather()
            weather_cache.fetched_at = asyncio.get_running_loop().time()
            weather_cache.last_success = datetime.now(timezone.utc).isoformat()
            weather_cache.error = None
        except Exception as exc:
            logger.exception("Weather refresh failed")
            weather_cache.error = str(exc)
        return weather_cache.value


async def current_weather() -> dict[str, Any] | None:
    return await refresh_weather()


CHAT_INSTRUCTIONS = """You are Chatty-01, the atmospheric research assistant for SkyStorm Data. Be friendly, calm, professional, clear, and scientifically responsible. Use only supplied retrieved weather data for claims about current conditions, active alerts, outlooks, and valid periods. Never invent observations, warnings, outlook categories, probabilities, valid times, issue times, or source quotations. Distinguish official SPC, CPC, NWS, model guidance, and SkyStorm discussion. Retrieval time is not product issue or valid time. If a layer is unavailable, say so; an empty layer is not automatically proof of zero risk. Do not infer local risk percentages from regional maps or claim a point is within a polygon without reliable spatial testing. Do not claim to have read Pivotal Weather, WDRB, or WAVE content unless included in supplied data. CPC outlooks are probabilities of above-, near-, or below-normal conditions, not deterministic local forecasts. Explain missing information. Direct users to official NWS warnings and local emergency instructions for safety."""


def _openai_response(question: str, weather: dict[str, Any]) -> str:
    response = requests.post(
        "https://api.openai.com/v1/responses",
        headers={"Authorization": f"Bearer {OPENAI_API_KEY}", "Content-Type": "application/json"},
        json={
            "model": OPENAI_MODEL,
            "instructions": CHAT_INSTRUCTIONS,
            "input": json.dumps({"question": question, "weatherData": weather}),
        },
        timeout=60,
    )
    if not response.ok:
        logger.error("OpenAI response error %s: %s", response.status_code, response.text[:500])
        raise HTTPException(status_code=502, detail="The AI service could not complete this request. Please try again later.")
    result = response.json()
    answer = "\n".join(
        item.get("text", "")
        for output in result.get("output", [])
        for item in output.get("content", [])
        if item.get("type") == "output_text"
    ).strip()
    if not answer:
        raise HTTPException(status_code=502, detail="The AI service returned no readable answer.")
    return answer


@api_router.get("/")
async def api_root() -> dict[str, str]:
    return {"message": "SkyStorm Data API"}


@api_router.get("/chatty/health")
async def chatty_health() -> dict[str, Any]:
    return {
        "ok": True,
        "aiConfigured": bool(OPENAI_API_KEY),
        "feeds": ["NWS alerts", "NWS local forecast", "SPC outlooks", "CPC outlooks"],
        "lastSuccessfulRefresh": weather_cache.last_success,
        "lastRefreshAttempt": weather_cache.last_attempt,
        "refreshInProgress": weather_cache.lock.locked(),
        "refreshError": weather_cache.error,
    }


@api_router.get("/chatty/snapshot")
async def chatty_snapshot() -> dict[str, Any]:
    data = await current_weather()
    if data is None:
        raise HTTPException(status_code=503, detail=weather_cache.error or "Weather sources unavailable")
    return data


@api_router.post("/chatty/refresh")
async def chatty_refresh() -> dict[str, Any]:
    data = await refresh_weather(force=True)
    if data is None:
        raise HTTPException(status_code=503, detail=weather_cache.error or "Weather sources unavailable")
    return data


@api_router.post("/chatty/ask")
@api_router.post("/chat")
async def chatty_ask(request: ChatRequest) -> dict[str, Any]:
    if not OPENAI_API_KEY:
        raise HTTPException(status_code=503, detail="Chatty AI is not configured. Set OPENAI_API_KEY on the server.")
    question = request.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Please enter a weather question.")
    weather = await current_weather()
    if weather is None:
        raise HTTPException(status_code=503, detail="Weather feeds are unavailable, so Chatty cannot verify current data.")
    answer = await asyncio.to_thread(_openai_response, question, weather)
    return {
        "answer": answer,
        "shortBrief": answer[:260],
        "retrievedAt": weather["retrievedAt"],
        "sources": [
            {"name": "NWS active alerts", "url": "https://www.weather.gov/alerts", "status": "checked" if not weather["nws"]["failedStates"] else "partially checked"},
            {"name": "SPC outlooks", "url": SOURCES["spcHome"], "status": "retrieved; verify issue and valid time"},
            {"name": "CPC outlooks", "url": SOURCES["cpcHome"], "status": "retrieved; verify issue and valid time"},
        ],
    }


class StatusCheck(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    client_name: str
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class StatusCheckCreate(BaseModel):
    client_name: str = Field(min_length=1, max_length=200)


@api_router.post("/status", response_model=StatusCheck)
async def create_status_check(payload: StatusCheckCreate) -> StatusCheck:
    if db is None:
        raise HTTPException(status_code=503, detail="Status storage is not configured.")
    record = StatusCheck(client_name=payload.client_name)
    document = record.model_dump()
    document["timestamp"] = document["timestamp"].isoformat()
    await db.status_checks.insert_one(document)
    return record


@api_router.get("/status", response_model=list[StatusCheck])
async def get_status_checks() -> list[StatusCheck]:
    if db is None:
        raise HTTPException(status_code=503, detail="Status storage is not configured.")
    records = await db.status_checks.find({}, {"_id": 0}).to_list(1000)
    for record in records:
        if isinstance(record.get("timestamp"), str):
            record["timestamp"] = datetime.fromisoformat(record["timestamp"])
    return [StatusCheck(**record) for record in records]


app.include_router(api_router)


@app.get("/health")
async def root_health() -> dict[str, Any]:
    return await chatty_health()


@app.on_event("shutdown")
async def shutdown_clients() -> None:
    if mongo_client is not None:
        mongo_client.close()
