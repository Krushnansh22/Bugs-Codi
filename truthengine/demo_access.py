"""Local-only simulated roles. A demo session does not identify a person."""

from dataclasses import dataclass
from secrets import token_urlsafe
from threading import Lock
from time import monotonic
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response

router = APIRouter(prefix="/api/demo/session")
COOKIE = "truthengine_demo"
TTL = 8 * 60 * 60
LOCK = Lock()


@dataclass(frozen=True)
class DemoSession:
    id: str
    role: Literal["viewer", "reviewer"]


sessions: dict[str, tuple[DemoSession, float]] = {}


def start_session(request: Request, response: Response, role: Literal["viewer", "reviewer"]):
    now = monotonic()
    token = token_urlsafe(32)
    session = DemoSession(uuid4().hex, role)
    with LOCK:
        expired = [key for key, (_, expiry) in sessions.items() if expiry <= now]
        for key in expired:
            del sessions[key]
        sessions.pop(request.cookies.get(COOKIE, ""), None)
        sessions[token] = (session, now + TTL)
    response.set_cookie(COOKIE, token, max_age=TTL, httponly=True, samesite="strict",
                        secure=request.url.scheme == "https")
    return session


def demo_session(request: Request, response: Response) -> DemoSession:
    with LOCK:
        record = sessions.get(request.cookies.get(COOKIE, ""))
        if record and record[1] > monotonic():
            return record[0]
    return start_session(request, response, "viewer")


def require_reviewer(session: DemoSession = Depends(demo_session)) -> DemoSession:
    if session.role != "reviewer":
        raise HTTPException(403, "Switch to simulated Reviewer mode to perform this action.")
    return session


@router.get("")
def current_role(session: DemoSession = Depends(demo_session)):
    return {"role": session.role}


@router.post("/reviewer")
def enter_reviewer(request: Request, response: Response):
    return {"role": start_session(request, response, "reviewer").role}


@router.delete("")
def leave_reviewer(request: Request, response: Response):
    return {"role": start_session(request, response, "viewer").role}
