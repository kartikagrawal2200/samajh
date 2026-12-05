# Deploying Samajh

Backend (FastAPI) goes on **Render** (free tier). Frontend (static HTML/CSS/JS) goes on **Netlify** or **Vercel**.
Deploy the backend first, because the frontend needs its URL.

---

## 0. Before you start

- [ ] Code is pushed to a GitHub repo with this layout:
  ```
  samajh/
  ├── backend/   (main.py, chat.py, ..., requirements.txt)
  └── frontend/  (index.html, style.css, app.js)
  ```
- [ ] `.env` is in `.gitignore`. **Never commit your Gemini key.** If it ever leaks, delete it in Google AI Studio and create a new one.
- [ ] `backend/requirements.txt` exists (see below).
- [ ] `backend/main.py` has a health route (Render uses it to check the app is alive):
  ```python
  @app.get("/health")
  def health():
      return {"status": "ok"}
  ```
- [ ] The frontend reads the backend URL from one place: the `API_BASE` line at the top of `frontend/app.js`:
  ```js
  const API_BASE = "http://localhost:8000"; // change to the Render URL after step 1
  ```
  Also check that `USE_MOCK` is `false` on the line below it.

`backend/requirements.txt`:
```
fastapi
uvicorn[standard]
python-multipart
python-dotenv
google-genai
pydantic>=2
```
(`python-multipart` is required for the file upload in `/api/analyze`.)

---

## 1. Backend on Render (free tier)

1. Go to **render.com** and sign up with GitHub.
2. Click **New +** → **Web Service** → connect your `samajh` repository.
3. Fill in the form:

   | Field | Value |
   |---|---|
   | Name | `samajh-api` (this becomes part of your URL) |
   | Region | Closest to your users (Singapore is closest to India) |
   | Branch | `main` |
   | **Root Directory** | `backend` |
   | Runtime | `Python 3` |
   | **Build Command** | `pip install -r requirements.txt` |
   | **Start Command** | `uvicorn main:app --host 0.0.0.0 --port $PORT` |
   | Instance Type | **Free** |

4. Open **Advanced** and add environment variables:

   | Key | Value |
   |---|---|
   | `GEMINI_API_KEY` | your key from Google AI Studio |
   | `PYTHON_VERSION` | `3.12.3` (optional, pins the Python version) |
   | `GEMINI_MODEL` | optional, e.g. `gemini-2.5-flash` (used by `chat.py`) |

   Also set **Health Check Path** to `/health`.
5. Click **Create Web Service**. Watch the logs until you see the service is live.
6. Test it:
   ```bash
   curl https://samajh-k.onrender.com/health
   ```
   and open `https://samajh-k.onrender.com/docs` to try every endpoint in the browser.
7. Test the chat endpoint:
   ```bash
   curl -X POST https://samajh-k.onrender.com/api/chat \
     -H "Content-Type: application/json" \
     -d '{"analysis":{"doc_type":"rent agreement","summary":"11 month rent agreement, deposit ₹50,000"},"history":[],"question":"Deposit kab wapas milega?","language":"hinglish"}'
   ```

**Free-tier things to know**
- The service **goes to sleep after about 15 minutes without traffic**; the next request can take up to a minute to wake it. **Open `/health` a couple of minutes before a demo or judging.**
- Free instances have limited memory (512 MB). Keep uploads small (compress phone photos before sending, or resize in the frontend).
- Do not save uploaded files on disk; the disk is wiped on every deploy and restart. Samajh processes files in memory, so this is fine.
- Every `git push` to `main` redeploys automatically.

### Render environment & region notes
- **Environment variables on Render:** Set `GEMINI_API_KEY`, `GEMINI_MODEL`, and `ALLOWED_ORIGINS` (a comma-separated list of the Vercel and Render site links, with no spaces and no trailing slash, e.g. `https://samajh-frontend-nqre.vercel.app,https://samajh-k.onrender.com`).
- **Keep `.env` private:** Never commit `.env` to Git. Keep local keys in `backend/.env` and production keys in Render's Environment settings.
- **Region restriction error:** If Gemini returns `"User location is not supported for the API use"`, create the Render web service again in a different region and avoid **Frankfurt**.
- **Cold starts on free tier:** The free Render backend sleeps after 15 minutes of inactivity, so the first request after idle time can take about a minute.

---

## 2. Frontend on Netlify

1. Edit the `API_BASE` line at the top of `frontend/app.js` and set the real backend URL:
   ```js
   const API_BASE = "https://samajh-k.onrender.com";
   ```
   Commit and push.

**Option A: drag and drop (fastest)**
1. Open **app.netlify.com/drop**.
2. Drag the `frontend` folder onto the page.
3. You get a URL like `https://random-name.netlify.app`. Rename it under **Site configuration → Change site name**.

**Option B: from GitHub (auto-deploys on every push)**
1. **Add new site → Import an existing project** → pick your repo.
2. Leave **Base directory** empty, leave **Build command** empty, and set **Publish directory** to `frontend`.
3. Click **Deploy**.

---

## 2 (alternative). Frontend on Vercel

**From the dashboard**
1. **Add New → Project** → import your repo.
2. Set **Root Directory** to `frontend`.
3. Set **Framework Preset** to `Other`. Leave **Build Command** and **Output Directory** empty.
4. Click **Deploy**.

**From the CLI**
```bash
cd frontend
npx vercel --prod
```

---

## 3. Final check

1. Open your frontend URL on your **phone** (this is how most users will use it).
2. Upload a photo and a PDF, try all three languages.
3. Try the calendar download, the email draft and the chat.

CORS is open to all origins in `main.py`, so no extra CORS setup is needed. For production, you can later restrict `allow_origins` to your frontend URL.

---

## 4. Troubleshooting

| Problem | Likely cause and fix |
|---|---|
| First request is very slow or fails | Render free instance was asleep. Wait a minute and retry; open `/health` before demos. |
| Browser console: `CORS error` | Backend crashed or sleeping (the error page has no CORS headers). Check the Render logs. Also confirm `CORSMiddleware` is added in `main.py`. |
| `Failed to fetch` / mixed content | Frontend uses `http://` for the API. Use the `https://` Render URL. |
| `Server is missing its Gemini API key` | `GEMINI_API_KEY` not set in Render → Environment. Add it and redeploy. |
| `429 Too many requests` | Gemini free-tier rate limit. Wait a minute, or enable billing for a higher quota. |
| `RuntimeError: Form data requires "python-multipart"` | Add `python-multipart` to `requirements.txt`. |
| `ModuleNotFoundError: No module named 'chat'` | Root Directory on Render must be `backend`, and the start command must be `main:app` (not `backend.main:app`). |
| Frontend still calls `localhost` | `API_BASE` in `app.js` not updated, or the browser cached it. Hard refresh. |