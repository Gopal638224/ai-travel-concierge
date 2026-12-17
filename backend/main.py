import os
from datetime import datetime, timezone

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, EmailStr
from sqlalchemy import select
from sqlalchemy.orm import Session

from auth import create_token, get_current_user, hash_password, verify_password
from database import Base, engine, get_db
from models import Message, Trip, User

load_dotenv()

N8N_WEBHOOK_URL = os.getenv(
    "N8N_WEBHOOK_URL", "http://localhost:5678/webhook/travel-chat"
)

Base.metadata.create_all(engine)

app = FastAPI(title="AI Travel Concierge")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatRequest(BaseModel):
    message: str
    session_id: str = "default"


class AuthRequest(BaseModel):
    email: EmailStr
    password: str


TRIP_FIELDS = (
    "origin",
    "destination",
    "purpose",
    "duration",
    "travelers",
    "budget",
    "priorities",
)


def clean_trip(raw):
    """Keep only known values so the Trip Planner panel never gets blanked."""
    trip = {}
    if not isinstance(raw, dict):
        return trip

    for key in ("origin", "destination", "travelers"):
        value = raw.get(key)
        if value not in (None, ""):
            trip[key] = str(value)

    purpose = raw.get("purpose")
    if purpose not in (None, "", "unknown"):
        trip["purpose"] = str(purpose).capitalize()

    duration = raw.get("duration")
    if isinstance(duration, (int, float)):
        days = int(duration)
        trip["duration"] = f"{days} day" if days == 1 else f"{days} days"

    budget = raw.get("budget")
    if isinstance(budget, (int, float)):
        trip["budget"] = f"{int(budget):,}"

    priorities = raw.get("priorities")
    if isinstance(priorities, list) and priorities:
        trip["priorities"] = priorities

    return trip


def trip_to_dict(trip: Trip):
    return {
        "origin": trip.origin or "",
        "destination": trip.destination or "",
        "purpose": trip.purpose or "",
        "duration": trip.duration or "",
        "travelers": trip.travelers or "",
        "budget": trip.budget or "",
        "priorities": trip.priorities or [],
    }


@app.get("/")
def home():
    return {"message": "AI Travel Concierge Backend is Running!"}


# ---------------------------------------------------------------
# Chat (needs login; calls the n8n workflow and saves everything)
# ---------------------------------------------------------------
@app.post("/chat")
async def chat(
    request: ChatRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    # 1. find or create the trip (it must belong to this user)
    trip = db.get(Trip, request.session_id)
    if trip is not None and trip.user_id != user.id:
        raise HTTPException(status_code=404, detail="Trip not found")
    if trip is None:
        trip = Trip(id=request.session_id, user_id=user.id, priorities=[])
        db.add(trip)
        db.flush()

    db.add(Message(trip_id=trip.id, sender="user", text=request.message))
    db.commit()

    # 2. ask the n8n workflow
    payload = {"chatInput": request.message, "sessionId": request.session_id}
    try:
        async with httpx.AsyncClient(timeout=90) as client:
            response = await client.post(N8N_WEBHOOK_URL, json=payload)
            response.raise_for_status()
            data = response.json()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(status_code=502, detail="Travel workflow is unavailable")

    if isinstance(data, list) and data:
        data = data[0]

    reply = data.get("output") if isinstance(data, dict) else None
    if not reply:
        raise HTTPException(status_code=502, detail="Empty reply from workflow")

    # 3. save the AI reply and update the trip details
    info = clean_trip(data.get("trip"))

    db.add(Message(trip_id=trip.id, sender="ai", text=reply))
    for key in TRIP_FIELDS:
        if key in info:
            setattr(trip, key, info[key])
    if info.get("destination"):
        trip.title = "Trip to " + info["destination"]
    trip.updated_at = datetime.now(timezone.utc)
    db.commit()

    return {"reply": reply, "trip": info}


# ---------------------------------------------------------------
# My Trips (each user sees only their own trips)
# ---------------------------------------------------------------
@app.get("/trips")
def list_trips(
    db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    rows = db.scalars(
        select(Trip)
        .where(Trip.user_id == user.id)
        .order_by(Trip.updated_at.desc())
    ).all()
    return [
        {
            "id": t.id,
            "title": t.title,
            "destination": t.destination or "",
            "duration": t.duration or "",
            "updated_at": t.updated_at.isoformat() if t.updated_at else "",
        }
        for t in rows
    ]


@app.get("/trips/{trip_id}")
def get_trip(
    trip_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    trip = db.get(Trip, trip_id)
    if trip is None or trip.user_id != user.id:
        raise HTTPException(status_code=404, detail="Trip not found")
    return {
        "id": trip.id,
        "title": trip.title,
        "trip": trip_to_dict(trip),
        "messages": [{"sender": m.sender, "text": m.text} for m in trip.messages],
    }


@app.delete("/trips/{trip_id}")
def delete_trip(
    trip_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    trip = db.get(Trip, trip_id)
    if trip is None or trip.user_id != user.id:
        raise HTTPException(status_code=404, detail="Trip not found")
    db.delete(trip)
    db.commit()
    return {"deleted": trip_id}


# ---------------------------------------------------------------
# Authentication (JWT)
# ---------------------------------------------------------------
@app.post("/auth/register")
def register(body: AuthRequest, db: Session = Depends(get_db)):
    email = body.email.lower()
    if len(body.password) < 6:
        raise HTTPException(
            status_code=400, detail="Password must be at least 6 characters"
        )
    if len(body.password.encode("utf-8")) > 72:
        raise HTTPException(status_code=400, detail="Password is too long")
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(status_code=400, detail="Email already registered")

    user = User(email=email, password_hash=hash_password(body.password))
    db.add(user)
    db.commit()
    db.refresh(user)
    return {"token": create_token(user.id), "email": user.email}


@app.post("/auth/login")
def login(body: AuthRequest, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Wrong email or password")
    return {"token": create_token(user.id), "email": user.email}


@app.get("/auth/me")
def me(user: User = Depends(get_current_user)):
    return {"id": user.id, "email": user.email}