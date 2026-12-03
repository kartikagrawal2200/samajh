# CONTRACT.md

Project: Samajh - AI explainer for confusing documents (photo/PDF -> simple Hinglish/Hindi/English explanation)
Stack: Python FastAPI backend (backend/), vanilla HTML/CSS/JS frontend (frontend/), Gemini API via google-genai SDK.
API key only from backend/.env (GEMINI_API_KEY). Never commit it.

POST /api/analyze   (multipart form: file = image or pdf, language = hinglish|hindi|english)
-> {
  "doc_type": "rent agreement",
  "summary": "...",
  "amounts": [{"label": "Deposit", "value": "₹50,000"}],
  "deadlines": [{"title": "Pay rent", "date": "2026-12-10", "action": "..."}],
  "risks": [{"clause": "...", "why_risky": "...", "severity": "high|medium|low"}],
  "sources": [{"title": "...", "url": "..."}]
}

POST /api/calendar     JSON {title, date, notes}                    -> .ics file download
POST /api/draft-email  JSON {analysis, goal, language}              -> {subject, body}
POST /api/chat         JSON {analysis, history, question, language} -> {reply}

Rules: do not rename fields. All routers are FastAPI APIRouter objects included in backend/main.py.
CORS allowed for all origins.
