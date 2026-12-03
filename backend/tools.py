"""
backend/tools.py  -  Samajh helper endpoints

Exposes `tools_router` (a FastAPI APIRouter) with:
    POST /api/calendar     {title, date, notes}              -> .ics file download
    POST /api/draft-email  {analysis, goal, language}        -> {subject, body}

Also exposes helpers for backend/analyze (or wherever /api/analyze lives):
    analyze_with_grounding(client, contents, config)  -> (response, sources)
    extract_sources(response)                          -> [{"title", "url"}, ...]
    parse_json_from_text(text)                         -> dict

Usage in backend/main.py:
    from tools import tools_router
    app.include_router(tools_router)

Requires: fastapi, google-genai, python-dotenv, pydantic
The API key is read ONLY from backend/.env  (GEMINI_API_KEY=...).
Optional: GEMINI_MODEL in .env to override the default model.
"""

import json
import os
import re
import sys
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional, Tuple

from dotenv import load_dotenv
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from google import genai
from google.genai import types
from pydantic import BaseModel, Field

_BACKEND_DIR = str(Path(__file__).resolve().parent)
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from gemini_client import (
    DEFAULT_MODEL,
    generate_with_fallback,
    get_active_client,
    get_api_keys,
)

# --------------------------------------------------------------------------- #
# Config
# --------------------------------------------------------------------------- #

# Load backend/.env no matter where uvicorn is started from.
load_dotenv(Path(__file__).resolve().parent / ".env")

Language = Literal["hinglish", "hindi", "english", "spanish", "german", "french", "japanese"]

LANGUAGE_INSTRUCTIONS = {
    "hinglish": (
        "Write in Hinglish: natural conversational Hindi written in Roman "
        "(English) letters, mixing common English words the way people text "
        "in India. Example tone: 'Aapka deposit ₹50,000 hai.'"
    ),
    "hindi": "Write in simple, clear Hindi using Devanagari script.",
    "english": "Write in simple, clear English.",
    "spanish": "Write in simple, clear, polite Spanish (Español).",
    "german": "Write in simple, clear, polite German (Deutsch).",
    "french": "Write in simple, clear, polite French (Français).",
    "japanese": "Write in simple, clear, polite Japanese (日本語, です/ます style).",
}

tools_router = APIRouter(tags=["tools"])

def get_client() -> genai.Client:
    """Return the active google-genai client built from configured GEMINI_API_KEY* (.env)."""
    try:
        return get_active_client()
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc))


# --------------------------------------------------------------------------- #
# Request / response models  (field names follow CONTRACT.md exactly)
# --------------------------------------------------------------------------- #

class CalendarRequest(BaseModel):
    title: str = Field(..., min_length=1)
    date: str = Field(..., description="YYYY-MM-DD")
    notes: Optional[str] = ""


class DraftEmailRequest(BaseModel):
    analysis: Dict[str, Any]
    goal: str = Field(..., min_length=1)
    language: Language = "hinglish"


class EmailDraft(BaseModel):
    """Also used as the Gemini structured-output schema."""
    subject: str
    body: str


# --------------------------------------------------------------------------- #
# 1) /api/calendar  ->  .ics download
# --------------------------------------------------------------------------- #

def _ics_escape(text: str) -> str:
    """Escape text values per RFC 5545 section 3.3.11."""
    return (
        text.replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\r", "\\n")
        .replace("\n", "\\n")
    )


def _ics_fold(line: str) -> str:
    """Fold a content line to max 75 octets (UTF-8 safe), per RFC 5545."""
    parts: List[str] = []
    current, size = "", 0
    for ch in line:
        n = len(ch.encode("utf-8"))
        if size + n > 75:
            parts.append(current)
            current, size = " " + ch, 1 + n  # continuation lines start with a space
        else:
            current += ch
            size += n
    parts.append(current)
    return "\r\n".join(parts)


def build_ics(title: str, day: date, notes: str = "") -> str:
    """
    Build a valid iCalendar (.ics) string for an all-day event.

    Args:
        title: Event summary.
        day:   The event date.
        notes: Optional description text.

    Returns:
        The full .ics text with CRLF line endings. Includes a reminder
        alarm that fires one day before the event.
    """
    now = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Samajh//Document Explainer//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "BEGIN:VEVENT",
        f"UID:{uuid.uuid4()}@samajh.app",
        f"DTSTAMP:{now}",
        f"DTSTART;VALUE=DATE:{day.strftime('%Y%m%d')}",
        f"DTEND;VALUE=DATE:{(day + timedelta(days=1)).strftime('%Y%m%d')}",
        f"SUMMARY:{_ics_escape(title)}",
    ]
    if notes:
        lines.append(f"DESCRIPTION:{_ics_escape(notes)}")
    lines += [
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        f"DESCRIPTION:{_ics_escape(title)}",
        "TRIGGER:-P1D",
        "END:VALARM",
        "END:VEVENT",
        "END:VCALENDAR",
    ]
    return "\r\n".join(_ics_fold(l) for l in lines) + "\r\n"


@tools_router.post("/api/calendar")
def create_calendar_event(req: CalendarRequest) -> Response:
    """
    Return a downloadable .ics calendar file for {title, date, notes}.

    `date` must be YYYY-MM-DD (a trailing time part is ignored).
    Responds 422 for an invalid date.
    """
    try:
        day = date.fromisoformat(req.date.strip()[:10])
    except ValueError:
        raise HTTPException(status_code=422, detail="date must be in YYYY-MM-DD format")

    ics_text = build_ics(req.title.strip(), day, (req.notes or "").strip())

    slug = re.sub(r"[^A-Za-z0-9]+", "-", req.title).strip("-").lower()[:40]
    filename = f"{slug or 'samajh-reminder'}.ics"

    return Response(
        content=ics_text.encode("utf-8"),
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# --------------------------------------------------------------------------- #
# 2) /api/draft-email  ->  {subject, body}
# --------------------------------------------------------------------------- #

def _draft_prompt(analysis: Dict[str, Any], goal: str, language: str) -> str:
    analysis_json = json.dumps(analysis, ensure_ascii=False)[:12000]
    return (
        "You are helping an ordinary person write an email about a document "
        "they received. Below is an analysis of that document (JSON), followed "
        "by what the person wants to achieve.\n\n"
        f"DOCUMENT ANALYSIS:\n{analysis_json}\n\n"
        f"GOAL OF THE EMAIL: {goal}\n\n"
        "Write the email from the person's point of view. Be polite, clear and "
        "firm where needed. Use only facts present in the analysis (amounts, "
        "dates, clauses); never invent details. Keep the body short and well "
        "structured, start with a greeting, and end with a sign-off using the "
        "placeholder [Your Name]. Use [Recipient Name] if the recipient's name "
        "is unknown.\n\n"
        f"LANGUAGE: {LANGUAGE_INSTRUCTIONS[language]}"
    )


@tools_router.post("/api/draft-email", response_model=EmailDraft)
def draft_email(req: DraftEmailRequest) -> EmailDraft:
    """
    Draft an email about the analysed document using Gemini structured output.

    Returns {"subject": str, "body": str} in the requested language.
    """
    if not get_api_keys():
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY is not set. Add it to backend/.env")

    prompt = _draft_prompt(req.analysis, req.goal, req.language)
    cfg = types.GenerateContentConfig(
        response_mime_type="application/json",
        response_schema=EmailDraft,
        temperature=0.4,
    )
    try:
        response = generate_with_fallback(prompt, config=cfg, model=DEFAULT_MODEL)
        draft = response.parsed
        if not isinstance(draft, EmailDraft):
            draft = EmailDraft(**parse_json_from_text(response.text or ""))
        return draft
    except HTTPException:
        raise
    except Exception as exc:  # network error, quota, bad output, etc.
        raise HTTPException(status_code=502, detail=f"Email drafting failed: {exc}")


# --------------------------------------------------------------------------- #
# 3) Google Search grounding helper
# --------------------------------------------------------------------------- #

def extract_sources(response: Any) -> List[Dict[str, str]]:
    """
    Pull source titles and URLs out of a Gemini response's grounding metadata.

    Returns the contract's "sources" list: [{"title": "...", "url": "..."}],
    de-duplicated by URL. Returns [] if the response has no grounding data.

    Note: Google returns redirect links (vertexaisearch.cloud.google.com/...)
    as the URL and usually the site's domain as the title. They work fine as
    clickable links.
    """
    sources: List[Dict[str, str]] = []
    seen = set()
    for candidate in getattr(response, "candidates", None) or []:
        metadata = getattr(candidate, "grounding_metadata", None)
        for chunk in getattr(metadata, "grounding_chunks", None) or []:
            web = getattr(chunk, "web", None)
            url = getattr(web, "uri", None)
            if not url or url in seen:
                continue
            seen.add(url)
            sources.append({"title": getattr(web, "title", None) or url, "url": url})
    return sources


def analyze_with_grounding(
    client: Optional[genai.Client],
    contents: Any,
    config: Optional[Any] = None,
    model: Optional[str] = None,
) -> Tuple[Any, List[Dict[str, str]]]:
    """
    Run a Gemini call with Google Search grounding turned on.

    Args:
        client:   Optional google-genai Client. Pass None to use multi-key rotation.
        contents: Prompt contents (text, and/or file parts such as
                  types.Part.from_bytes(...) for the uploaded image/PDF).
        config:   Optional types.GenerateContentConfig (or dict). It is copied,
                  never mutated. The google_search tool is added to it.
        model:    Optional model override (defaults to DEFAULT_MODEL).

    Returns:
        (response, sources) where `sources` is the contract's list of
        {"title", "url"} dicts taken from the grounding metadata.

    Important: Gemini does not allow Google Search together with JSON mode,
    so any response_mime_type / response_schema in `config` is removed. Ask for
    JSON in the prompt instead and parse `response.text` with
    parse_json_from_text().
    """
    if config is None:
        cfg = types.GenerateContentConfig()
    elif isinstance(config, dict):
        cfg = types.GenerateContentConfig(**config)
    else:
        cfg = config

    tools = list(cfg.tools or [])
    if not any(getattr(t, "google_search", None) for t in tools):
        tools.append(types.Tool(google_search=types.GoogleSearch()))

    cfg = cfg.model_copy(
        update={"tools": tools, "response_mime_type": None, "response_schema": None}
    )

    if client is None:
        response = generate_with_fallback(
            contents,
            config=cfg,
            model=model or DEFAULT_MODEL,
            retry_models_on_429=False,
        )
    else:
        response = client.models.generate_content(
            model=model or DEFAULT_MODEL,
            contents=contents,
            config=cfg,
        )
    return response, extract_sources(response)


def parse_json_from_text(text: str) -> Dict[str, Any]:
    """
    Parse a JSON object out of model text, tolerating ```json fences and
    extra words around it. Raises ValueError if no JSON object is found.
    """
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.IGNORECASE)
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        start, end = cleaned.find("{"), cleaned.rfind("}")
        if start != -1 and end > start:
            return json.loads(cleaned[start : end + 1])
        raise ValueError("No JSON object found in model output")


# --------------------------------------------------------------------------- #
# Quick test:  python tools.py          (offline checks only)
#              python tools.py --live   (also calls Gemini; needs GEMINI_API_KEY)
# --------------------------------------------------------------------------- #

if __name__ == "__main__":
    import sys

    # --- offline: ICS generation -------------------------------------------
    ics = build_ics("Pay rent, urgent", date(2026, 12, 10), "Send ₹15,000; to landlord\nUse UPI")
    assert ics.startswith("BEGIN:VCALENDAR\r\n") and ics.endswith("END:VCALENDAR\r\n")
    assert "DTSTART;VALUE=DATE:20261210" in ics and "DTEND;VALUE=DATE:20261211" in ics
    assert "SUMMARY:Pay rent\\, urgent" in ics
    assert all(len(l.encode("utf-8")) <= 75 for l in ics.split("\r\n"))
    print("ICS OK\n" + ics)

    # --- offline: JSON parsing + source extraction -------------------------
    assert parse_json_from_text('```json\n{"a": 1}\n```') == {"a": 1}

    class _Obj:  # tiny fake response to test extract_sources without network
        def __init__(self, **kw):
            self.__dict__.update(kw)

    fake = _Obj(candidates=[_Obj(grounding_metadata=_Obj(grounding_chunks=[
        _Obj(web=_Obj(uri="https://example.com/a", title="example.com")),
        _Obj(web=_Obj(uri="https://example.com/a", title="dup")),
    ]))])
    assert extract_sources(fake) == [{"title": "example.com", "url": "https://example.com/a"}]
    print("Parsing + sources OK")

    # --- live: Gemini calls ------------------------------------------------
    if "--live" in sys.argv:
        c = get_client()
        resp, srcs = analyze_with_grounding(
            c, "What is the usual security deposit limit for residential rent in India?"
        )
        print("\nGrounded answer:", (resp.text or "")[:300])
        print("Sources:", srcs)

        draft = draft_email(DraftEmailRequest(
            analysis={"doc_type": "rent agreement",
                      "amounts": [{"label": "Deposit", "value": "₹50,000"}]},
            goal="Ask the landlord to reduce the deposit to 2 months' rent",
            language="hinglish",
        ))
        print("\nSubject:", draft.subject, "\n\n" + draft.body)