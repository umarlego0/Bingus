# Bingus! 🎬

A cinema-themed movie & TV trivia quiz. Pick a featured title or search for
literally anything — Bingus builds a playable quiz either way.

## What's inside

```
bingus/
├── index.html          # markup for all four screens (home, drawer, quiz, results)
├── css/styles.css      # "Obsidian Theater" theme — dark, glassy, violet/amber accents
├── js/
│   ├── api.js          # TMDB + optional LLM network calls, key storage
│   ├── quizEngine.js   # question generation (local bank, LLM, procedural) + scoring
│   └── app.js          # all UI wiring — the only file that touches the DOM
├── data/featured.json  # 12 hand-crafted titles with 8 trivia questions each
├── .gitignore
└── README.md
```

There is **no build step and no server**. Open `index.html` in a browser, or
host the folder as-is on any static host.

## How the quiz engine works

Bingus uses a two-tier system so it can never show a blank or broken screen:

1. **Featured titles** (the grid on the home screen) pull straight from
   `data/featured.json` — hand-written questions, zero network calls, works
   offline.
2. **Anything you search for** goes through `js/api.js`:
   - If you've added a **TMDB API key**, Bingus fetches real cast, crew,
     release info, and (for TV) season lists for the exact title you typed.
   - If you've *also* added an **LLM key**, `js/quizEngine.js` asks the model
     to write deep, plot-specific multiple-choice questions grounded in that
     metadata.
   - If there's no LLM key (or the call fails), Bingus **procedurally**
     builds accurate questions from the TMDB metadata itself — director,
     cast, release year, genre, runtime, season count, tagline.
   - If there's no TMDB key either, a typed title still produces a short,
     generic-but-functional quiz rather than an empty page — add a TMDB key
     for the full experience.

## Adding your API keys

Open the **API Settings** button in the top-right navbar. Keys are written
only to `localStorage` in your own browser — they are never hardcoded into
the source and never leave your machine except to call TMDB/your LLM
endpoint directly.

- **TMDB key** — free at <https://www.themoviedb.org/settings/api>.
- **LLM key** — any OpenAI-compatible `chat/completions` endpoint (OpenAI,
  or an Anthropic/Gemini-compatible proxy). Set the endpoint URL in the same
  modal if you're not using OpenAI's default.

If you'd rather hardcode a key for local development, edit the `CONFIG`
object at the top of `js/api.js` — just don't commit real keys if this repo
is public (see `.gitignore`).

## Deploying

### GitHub Pages
1. Push this folder to a GitHub repo.
2. Repo **Settings → Pages → Build and deployment → Source: Deploy from a
   branch**, pick `main` and `/ (root)`.
3. Your site will be live at `https://<username>.github.io/<repo>/`.

### Vercel
1. `npm i -g vercel` (or use the Vercel dashboard → **Add New Project**).
2. From this folder, run `vercel` and accept the defaults — it's a static
   site, no framework/build command needed.
3. Vercel will give you a live URL immediately.

### Netlify
1. Drag-and-drop this folder onto <https://app.netlify.com/drop>, **or**
2. connect the GitHub repo and set build command to empty / publish
   directory to `.`.

## Controls

- Click/tap an answer, or use keyboard shortcuts `1–4` / `A–D`.
- Press `Enter` or `Space` to advance after seeing feedback.
- Mute sound effects anytime from the navbar — the preference is remembered.

## Notes

- Posters for featured titles use placeholder art (`placehold.co`) so the
  app works fully offline with zero keys. Add a TMDB key to get real
  posters for searched titles.
- Everything is vanilla ES6+ — no bundler, no framework, no `node_modules`.
