# Samajh (समझ)

**Understand any confusing document. Upload a photo or PDF, get a simple explanation in Hinglish, Hindi, English, Spanish, German, French, or Japanese.**

**Live Website / Demo:** [https://samajh-frontend-nqre.vercel.app/](https://samajh-frontend-nqre.vercel.app/)

Rent agreements, bank notices, loan papers, insurance forms and government letters are written in dense, formal language. Samajh ("understanding") reads the document for you and tells you, in the language you actually speak, what it is, how much you owe, what the deadlines are, and which clauses deserve a second look. Then you can ask follow-up questions, add deadlines to your calendar and draft a reply email.

> Samajh explains documents. It is **not a lawyer** and does not give legal advice. For anything high-stakes, it tells you to talk to a professional.

---

## Features

- **Photo or PDF in, plain language out.** Snap a picture of a paper or upload a PDF.
- **Seven languages:** Hinglish, Hindi (Devanagari), English, Spanish, German, French, and Japanese.
- **Installable app:** Install Samajh as a standalone PWA or download the Windows desktop launcher from the footer.
- **Structured breakdown:** document type, summary, key amounts, deadlines, and risky clauses rated `high`, `medium` or `low`.
- **Sources:** links that back up the explanation (Google Search grounding).
- **Add to calendar:** download an `.ics` file for any deadline, works with Google, Apple and Outlook calendars.
- **Draft an email:** tell Samajh your goal ("ask the landlord to return my deposit") and get a ready subject and body.
- **Follow-up chat:** ask "what happens if I pay late?". Answers stay grounded in your document, say when Samajh is not sure, and say when you should consult a lawyer.

---

## Architecture

```mermaid
flowchart TD
    User["User: photo or PDF of a document"] --> UI["Frontend (HTML, CSS, JS) on Netlify or Vercel"]

    UI -->|"file + language"| Analyze["POST /api/analyze"]
    UI -->|"title, date, notes"| Cal["POST /api/calendar"]
    UI -->|"analysis, goal, language"| Draft["POST /api/draft-email"]
    UI -->|"analysis, history, question, language"| Chat["POST /api/chat"]

    subgraph API["FastAPI backend on Render (main.py includes every router)"]
        Analyze
        Cal
        Draft
        Chat
    end

    Analyze --> Gemini["Gemini API via google-genai SDK"]
    Draft --> Gemini
    Chat --> Gemini
    Gemini --> Search["Google Search grounding"]
    Cal --> ICS[".ics file download"]
    Analyze -->|"doc_type, summary, amounts, deadlines, risks, sources"| UI
    Chat -->|"reply"| UI
    Draft -->|"subject, body"| UI
    ICS --> UI
```

**Flow in one line:** the user uploads a document, `/api/analyze` returns a structured analysis, and the frontend passes that same analysis object back into `/api/draft-email` and `/api/chat`, so every later step stays grounded in the document.

---

## Tech stack

| Layer | Tech |
|---|---|
| Backend | Python, FastAPI, Pydantic |
| AI | Gemini API through the `google-genai` SDK |
| Frontend | Vanilla HTML, CSS and JavaScript (no build step) |
| Hosting | Render (backend), Netlify or Vercel (frontend) |

## Project structure

```
samajh/
├── backend/
│   ├── main.py            # app, CORS, POST /api/analyze, includes the routers
│   ├── tools.py           # POST /api/calendar, POST /api/draft-email (tools_router)
│   ├── chat.py            # POST /api/chat        (chat_router)
│   ├── requirements.txt
│   ├── .env.example       # copy to .env and add your key (.env is never committed)
│   └── .env
├── frontend/
│   ├── index.html
│   ├── style.css
│   └── app.js             # API_BASE and USE_MOCK settings at the top
├── docs/
│   ├── DEPLOYMENT.md
│   └── PROMPTS.md
├── CONTRACT.md
└── README.md
```

> Tip: do not name a file `calendar.py`. It would shadow Python's built-in `calendar` module.

---

## Setup (local)

**Prerequisites:** Python 3.10+ and a free Gemini API key from [Google AI Studio](https://aistudio.google.com/).

**1. Clone and open the backend folder**

```bash
git clone https://github.com/<your-username>/samajh.git
cd samajh/backend
```

**2. Install the packages**

```bash
pip install -r requirements.txt
```

(Optional: create a virtual environment first with `python -m venv .venv`. Activate it with `.venv\Scripts\activate` on Windows, or `source .venv/bin/activate` on Mac/Linux.)

**3. Add your key.** Copy `.env.example` to a new file named `.env` inside `backend/`, then put your key in it:

```
GEMINI_API_KEY=your_real_key
GEMINI_MODEL=gemini-3.5-flash-lite
```

The key only lives in this file. It is never committed to Git.

**4. Run the API (from the `backend` folder)**

```bash
python -m uvicorn main:app --reload --port 8000
```

Open <http://localhost:8000/docs> to try every endpoint.

**5. Open the frontend.** In a second terminal:

```bash
cd samajh/frontend
python -m http.server 5500
```

Then open <http://localhost:5500>. The backend address is the `API_BASE` setting at the top of `frontend/app.js` (default `http://localhost:8000`).

### Environment variables

| Name | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | yes | Gemini API key, read from `backend/.env` or the host's environment |
| `GEMINI_MODEL` | no | Gemini model used by all endpoints. Defaults to `gemini-3.5-flash-lite` if not set |

Deployment steps for Render and Netlify/Vercel are in [DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## API reference

All field names are fixed by `CONTRACT.md`.

| Endpoint | Request | Response |
|---|---|---|
| `POST /api/analyze` | multipart form: `file` (image or PDF), `language` (`hinglish`, `hindi`, `english`, `spanish`, `german`, `french`, `japanese`) | `{doc_type, summary, amounts[], deadlines[], risks[], sources[]}` |
| `POST /api/calendar` | JSON `{title, date, notes}` | `.ics` file download |
| `POST /api/draft-email` | JSON `{analysis, goal, language}` | `{subject, body}` |
| `POST /api/chat` | JSON `{analysis, history, question, language}` | `{reply}` |

Example response from `/api/analyze`:

```json
{
  "doc_type": "rent agreement",
  "summary": "...",
  "amounts": [{ "label": "Deposit", "value": "₹50,000" }],
  "deadlines": [{ "title": "Pay rent", "date": "2026-12-10", "action": "..." }],
  "risks": [{ "clause": "...", "why_risky": "...", "severity": "high" }],
  "sources": [{ "title": "...", "url": "..." }]
}
```

Example call to `/api/chat`:

```bash
curl -X POST http://localhost:8000/api/chat \
  -H "Content-Type: application/json" \
  -d '{
    "analysis": { "doc_type": "rent agreement", "summary": "11 month agreement, deposit ₹50,000" },
    "history": [],
    "question": "Deposit kab wapas milega?",
    "language": "hinglish"
  }'
```

`history` is a list of earlier messages shaped like `{"role": "user" | "assistant", "content": "..."}`.

---

## Gemini features used

| # | Gemini feature | How Samajh uses it | Where |
|---|---|---|---|
| 1 | **Multimodal input** | Photos and PDFs are sent straight to Gemini as image/PDF parts. There is no separate OCR step, so tilted phone photos and mixed Hindi-English text are read in one pass. | `/api/analyze` |
| 2 | **Structured output** | Gemini is asked for JSON that follows a fixed schema (`doc_type`, `summary`, `amounts`, `deadlines`, `risks`, `sources`), so the frontend can render it without fragile text parsing. The email draft (`subject`, `body`) also comes back as structured JSON. | `/api/analyze`, `/api/draft-email` |
| 3 | **Multilingual output** | The `language` parameter (`hinglish`, `hindi`, `english`, `spanish`, `german`, `french`, `japanese`) controls the language of every explanation, email draft and chat reply. Hinglish means Hindi in Roman script, the way people actually text. | `/api/analyze`, `/api/draft-email`, `/api/chat` |
| 4 | **Function calling** | Gemini is given function declarations such as `create_calendar_event(title, date, notes)`. It decides which deadlines are actionable and returns clean arguments that map directly onto `/api/calendar`. | `/api/analyze` |
| 5 | **Google Search grounding** | The Google Search tool lets Gemini back its explanation with live web sources, which are returned in the `sources` array so users can verify claims. | `/api/analyze` |
| 6 | **Follow-up chat** | Multi-turn chat with the analysis placed in the system instruction and earlier turns sent as history. Rules in the prompt: answer from the document, label general knowledge, say "I'm not sure" when unsure, and recommend a lawyer for high-stakes questions. | `/api/chat` |

> Note: some Gemini models do not allow Google Search grounding in the same request as a JSON response schema. If yours does not, run grounding as its own call and merge the results into `sources`.

---

## Responsible use

- Samajh gives **explanations, not legal advice**. Laws differ by state and change over time.
- The AI can make mistakes. Always check important amounts and dates against the original document.
- Do not share Aadhaar, PAN, account numbers or OTPs. Samajh does not need them.
- Uploaded files are processed in memory and are not stored by the backend.

## License

Add your license here (for example MIT).