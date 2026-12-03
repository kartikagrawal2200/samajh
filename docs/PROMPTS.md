# Prompts for each Claude account

Start every prompt by pasting the full contents of CONTRACT.md where it says [paste it].

## Claude 1 - Backend core -> backend/main.py + backend/requirements.txt
Here is CONTRACT.md: [paste it]. Follow it exactly and don't rename fields.

Build backend/main.py (FastAPI) with POST /api/analyze. It accepts an image or PDF plus a language, and sends the file to the Gemini API (use the google-genai Python SDK and a current Flash model; check the official docs for the exact model name) with a structured-output JSON schema that matches the contract. The explanation text must be in the chosen language (Hinglish = Hindi written in English letters). Load GEMINI_API_KEY from backend/.env using python-dotenv. Add CORS, a GET /health route, file size and type validation, and clear error handling. At the bottom, leave commented lines showing where to include routers from tools.py and chat.py (tools_router, chat_router). Also give requirements.txt and exact run instructions (uvicorn main:app --reload). Give complete files only.

## Claude 2 - Frontend -> frontend/index.html, style.css, app.js
Here is CONTRACT.md: [paste it]. Follow it exactly.

Build a polished, mobile-first frontend in plain HTML, CSS and JS (no frameworks) for an app called Samajh, tagline "Every document, in your language."
Features: upload or camera capture (accept="image/*,application/pdf" capture), a language dropdown (Hinglish, Hindi, English), a loading state, and result cards for Summary, Amounts, Deadlines, Risks (color-coded high/medium/low) and Sources. Each deadline gets an "Add to calendar" button (POST /api/calendar, download the .ics) and each risk gets a "Draft email" button (POST /api/draft-email, show the result in a modal with copy button). Add a chat box at the bottom for follow-up questions (POST /api/chat, keep history in memory). Add a USE_MOCK flag with a hardcoded sample response so the UI works without the backend, and one API_BASE constant (default http://localhost:8000). Add a clean empty state and an error toast. Dark-mode friendly, modern look. Give complete files.

## Claude 3 - Tools -> backend/tools.py
Here is CONTRACT.md: [paste it]. Follow it exactly.

Write backend/tools.py exposing a FastAPI APIRouter called tools_router with:
1. POST /api/calendar: takes {title, date, notes}, returns a valid .ics file as a download (use the proper media type and Content-Disposition).
2. POST /api/draft-email: takes {analysis, goal, language}, uses the google-genai SDK with structured output (or function calling) to return {subject, body} in the chosen language. Load GEMINI_API_KEY from .env.
Also write a helper function analyze_with_grounding(client, contents, config) in the same file that enables Google Search grounding on a Gemini call and extracts source titles and URLs from the grounding metadata into the contract's "sources" list. Add docstrings and a short test snippet. It must be a standalone file that backend/main.py can import. Give the complete file.

## Claude 4 - Chat, deploy, docs -> backend/chat.py + docs/
Here is CONTRACT.md: [paste it]. Follow it exactly.

1. Write backend/chat.py exposing a FastAPI APIRouter called chat_router with POST /api/chat. It takes {analysis, history, question, language}, answers using only the analysis plus general knowledge via the google-genai SDK, replies in the chosen language, and says clearly when it is not sure or when a lawyer should be consulted. Load GEMINI_API_KEY from .env.
2. Give step-by-step deployment for the backend on Render (free tier, start command, env var) and the frontend on Netlify or Vercel.
3. Write a README.md with project description, features, a Mermaid architecture diagram, setup steps, and a section listing every Gemini feature used (multimodal input, structured output, multilingual output, function calling, Google Search grounding, follow-up chat).
4. Write a 3-minute pitch script and a 2-minute demo video script, with a story of an Indian family confused by a bank notice or rent agreement.
Give complete files.

## Kiro prompt 1 - wiring (after Claude 1, 3, 4 files are pasted in)
In backend/main.py, import tools_router from tools.py and chat_router from chat.py and include both with app.include_router. Change nothing else.

## Kiro prompt 2 - only if stuck
Run the backend and fix import or contract mismatches between main.py, tools.py and chat.py. Don't touch the frontend.
