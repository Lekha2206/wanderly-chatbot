# Wanderly: Tourism AI Chatbot (Frontend + Backend)

Frontend: HTML/CSS/JS (in `public/`). Backend: Node.js + Express (`server.js`), which calls Google Gemini.
The API key stays on the server in `.env`, never in the browser.

## Run locally
1. Install Node.js (LTS) from https://nodejs.org
2. Get a free key at https://aistudio.google.com/api-keys
3. Open `.env` and replace PASTE_YOUR_KEY_HERE with your key.
4. In a terminal inside this folder:
       npm install
       npm start
5. Open http://localhost:3000 in any browser.

## Deploy online (works on every device)
Push to GitHub (`.env` is ignored by `.gitignore`), then create a free Web Service on https://render.com:
Build command `npm install`, Start command `npm start`, and add the environment variable
GEMINI_API_KEY = your key. Render gives you a public link.

## Troubleshooting
- "Model is busy": change GEMINI_MODEL in .env (e.g. gemini-3.5-flash). The server also auto-tries other models.
- Status says offline demo: key missing in .env, or you forgot to restart after editing it.

## Prompt engineering techniques used (see prompts.js)
| Technique | Where |
|---|---|
| Role prompting | ROLE: "Wanderly, experienced travel consultant" |
| Instruction-based prompting | RULES + OUTPUT_FORMAT (topic limits, no invented prices, INR costs, format) |
| Few-shot prompting | EXAMPLES: vague request, specific question, off-topic request |
| Contextual prompting | "Plan my trip" form saves traveller context (destination, days, budget, interests) and injects it into every chat prompt |
| Prompt chaining | /api/plan: Step 1 profile extraction (JSON) -> Step 2 itinerary draft -> Step 3 reviewer checklist |

## Project structure
- server.js: Express backend, Gemini calls, retry and model fallback, rate limit
- prompts.js: every prompt in one file
- public/: frontend (index.html, style.css, app.js)
- .env: your API key (never upload this)
