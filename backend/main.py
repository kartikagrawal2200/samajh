import asyncio
import logging
import mimetypes
import os
import sys
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from google.genai import types
from google.genai.errors import APIError
from pydantic import BaseModel, Field, ValidationError

_BACKEND_DIR = str(Path(__file__).resolve().parent)
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from gemini_client import DEFAULT_MODEL, generate_with_fallback, get_api_keys

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------
load_dotenv(Path(__file__).resolve().parent / ".env")

GEMINI_MODEL = DEFAULT_MODEL
MAX_FILE_BYTES = 10 * 1024 * 1024  # 10 MB

ALLOWED_MIME_TYPES = {
    "application/pdf": "application/pdf",
    "image/jpeg": "image/jpeg",
    "image/jpg": "image/jpeg",  # some browsers send this
    "image/png": "image/png",
    "image/webp": "image/webp",
}

LANGUAGE_INSTRUCTIONS = {
    "hinglish": (
        "Write every explanation in Hinglish: Hindi words written in English (Roman) letters, "
        "in simple, everyday language. Example style: 'Yeh rent agreement 11 mahine ka hai.'"
    ),
    "hindi": (
        "Write every explanation in simple, everyday Hindi using Devanagari script. "
        "Avoid heavy legal jargon."
    ),
    "english": (
        "Write every explanation in simple, plain English. Avoid legal jargon, "
        "or explain it in brackets when it cannot be avoided."
    ),
    "spanish": (
        "Write every explanation in simple, everyday Spanish (Español). Avoid heavy legal jargon, "
        "or explain technical terms briefly in parentheses."
    ),
    "german": (
        "Write every explanation in simple, everyday German (Deutsch). Avoid heavy legal jargon, "
        "or explain technical terms briefly in parentheses."
    ),
    "french": (
        "Write every explanation in simple, everyday French (Français). Avoid heavy legal jargon, "
        "or explain technical terms briefly in parentheses."
    ),
    "japanese": (
        "Write every explanation in simple, polite everyday Japanese (日本語, です/ます style). "
        "Avoid heavy legal jargon, or explain technical terms briefly in parentheses."
    ),
}

SYSTEM_PROMPT = """You are Samajh, an assistant that explains confusing documents to ordinary people in India.
You receive a photo or PDF of a document (for example a rent agreement, loan letter, notice, bill, or government form).

Rules:
- Read the document carefully. Only report what is actually written in it. Never invent amounts, dates, clauses, or parties.
- If something is unclear or unreadable, say so in the summary instead of guessing.
- Keep names, numbers, dates and currency exactly as written in the document.
- Dates must be in YYYY-MM-DD format. If a date is not present or cannot be determined, use an empty string.
- Severity: "high" = could cost money, rights, or legal standing; "medium" = needs attention; "low" = minor or routine.
- For "sources", return an empty list unless the document itself cites a specific law, website, or reference with a URL.
- Return only the JSON that matches the schema.
"""

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("samajh")

# ---------------------------------------------------------------------------
# Response models (field names must match CONTRACT.md exactly)
# ---------------------------------------------------------------------------
class Amount(BaseModel):
    label: str = Field(description="What the amount is for, e.g. 'Deposit'.")
    value: str = Field(description="The amount exactly as written, e.g. '₹50,000'.")


class Deadline(BaseModel):
    title: str = Field(description="Short name of the deadline, e.g. 'Pay rent'.")
    date: str = Field(description="Date in YYYY-MM-DD format, or empty string if unknown.")
    action: str = Field(description="What the person needs to do by then.")


class Risk(BaseModel):
    clause: str = Field(description="The clause or statement from the document, quoted or closely paraphrased.")
    why_risky: str = Field(description="Plain-language explanation of why this matters.")
    severity: Literal["high", "medium", "low"]


class Source(BaseModel):
    title: str
    url: str


class AnalysisResult(BaseModel):
    doc_type: str = Field(description="Type of document, e.g. 'rent agreement'.")
    summary: str = Field(description="A simple explanation of the whole document in the requested language.")
    amounts: list[Amount]
    deadlines: list[Deadline]
    risks: list[Risk]
    sources: list[Source]


# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------
app = FastAPI(title="Samajh API", version="1.0.0")

_raw_origins = os.getenv("ALLOWED_ORIGINS", "")
ALLOWED_ORIGINS = [origin.strip() for origin in _raw_origins.split(",") if origin.strip()]
if not ALLOWED_ORIGINS:
    ALLOWED_ORIGINS = ["*"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_cache_headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if request.method == "GET" and (
        path.startswith("/assets/")
        or path in ("/style.css", "/app.js", "/manifest.webmanifest")
    ):
        response.headers.setdefault("Cache-Control", "public, max-age=3600")
    return response


@app.get("/health")
async def health():
    return {"status": "ok", "model": GEMINI_MODEL}


def _matches_signature(data: bytes, mime: str) -> bool:
    """Check the file's first bytes so a renamed file of the wrong type is rejected."""
    if mime == "application/pdf":
        return data.startswith(b"%PDF")
    if mime == "image/png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if mime == "image/jpeg":
        return data.startswith(b"\xff\xd8\xff")
    if mime == "image/webp":
        return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    return False


def _call_gemini(data: bytes, mime: str, language: str) -> str:
    """Blocking Gemini call. Runs in a worker thread so the event loop stays free."""
    if not get_api_keys():
        raise HTTPException(
            status_code=500,
            detail="GEMINI_API_KEY is not set. Add it to backend/.env and restart the server.",
        )

    user_prompt = (
        f"{LANGUAGE_INSTRUCTIONS[language]}\n\n"
        "Analyse the attached document and return the JSON."
    )
    config = types.GenerateContentConfig(
        system_instruction=SYSTEM_PROMPT,
        response_mime_type="application/json",
        response_schema=AnalysisResult,
        temperature=0.2,
    )
    parts = [
        types.Part.from_bytes(data=data, mime_type=mime),
        user_prompt,
    ]

    response = generate_with_fallback(parts, config=config, model=GEMINI_MODEL)
    return response.text or ""


@app.post("/api/analyze", response_model=AnalysisResult)
async def analyze(
    file: UploadFile = File(..., description="Image (JPEG, PNG, WEBP) or PDF, max 10 MB"),
    language: str = Form(..., description="hinglish | hindi | english | spanish | german | french | japanese"),
):
    # --- Validate language ---
    language = language.strip().lower()
    if language not in LANGUAGE_INSTRUCTIONS:
        allowed = ", ".join(LANGUAGE_INSTRUCTIONS)
        raise HTTPException(
            status_code=400,
            detail=f"Invalid language. Use one of: {allowed}.",
        )

    # --- Validate file type ---
    raw_type = (file.content_type or "").split(";")[0].strip().lower()
    mime = ALLOWED_MIME_TYPES.get(raw_type)
    if mime is None and raw_type in ("", "application/octet-stream") and file.filename:
        guessed, _ = mimetypes.guess_type(file.filename)
        if guessed:
            mime = ALLOWED_MIME_TYPES.get(guessed.lower())
    if mime is None:
        raise HTTPException(
            status_code=415,
            detail="Unsupported file type. Upload a JPEG, PNG, WEBP image or a PDF.",
        )

    # --- Read and validate size ---
    data = await file.read(MAX_FILE_BYTES + 1)
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded file is empty.")
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="File is too large. The maximum size is 10 MB.")

    # --- Validate actual file contents ---
    if not _matches_signature(data, mime):
        raise HTTPException(
            status_code=415,
            detail="The file contents do not match its type. Please upload a valid image or PDF.",
        )

    # --- Call Gemini ---
    try:
        raw_text = await asyncio.to_thread(_call_gemini, data, mime, language)
    except HTTPException:
        raise
    except APIError as exc:
        logger.exception("Gemini API error")
        raise HTTPException(
            status_code=502,
            detail=f"The AI service returned an error ({exc.code}). Please try again.",
        )
    except Exception:
        logger.exception("Unexpected error while calling Gemini")
        raise HTTPException(status_code=502, detail="Could not analyse the document. Please try again.")

    # --- Parse and validate the model output ---
    if not raw_text.strip():
        raise HTTPException(status_code=502, detail="The AI service returned an empty response.")

    try:
        result = AnalysisResult.model_validate_json(raw_text)
    except ValidationError:
        logger.error("Gemini returned JSON that does not match the schema: %s", raw_text[:500])
        raise HTTPException(
            status_code=502,
            detail="The AI response was incomplete. Please try again with a clearer image.",
        )

    # --- Fill sources using Google Search grounding ---
    try:
        # Build a short grounding prompt from doc_type and risks
        grounding_prompt = f"Are these fees, penalties and terms normal under Indian rules for {result.doc_type}? "
        if result.risks:
            grounding_prompt += "Specifically: "
            risk_parts = [f"{r.clause} ({r.why_risky})" for r in result.risks[:3]]
            grounding_prompt += "; ".join(risk_parts) + ". "
        grounding_prompt += f"Answer briefly in {language}."

        grounding_response, sources = await asyncio.to_thread(
            analyze_with_grounding,
            None,
            grounding_prompt,
            config=types.GenerateContentConfig(temperature=0.3),
            model=GEMINI_MODEL,
        )

        # Limit to 5 sources
        result.sources = sources[:5]
    except Exception as exc:
        logger.warning("Failed to fetch grounding sources: %s", exc)
        result.sources = []

    return result


# ---------------------------------------------------------------------------
# Routers
# ---------------------------------------------------------------------------
from tools import tools_router, analyze_with_grounding
from chat import chat_router

app.include_router(tools_router)
app.include_router(chat_router)

_FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"
if _FRONTEND_DIR.is_dir():
    app.mount("/", StaticFiles(directory=str(_FRONTEND_DIR), html=True), name="frontend")