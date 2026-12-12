/**
 * api.js — Bingus!
 * ------------------------------------------------------------------------
 * Wraps all outbound network calls: TMDB (The Movie Database) for real
 * posters/cast/metadata, and an optional LLM endpoint for deep trivia
 * generation. Nothing in this file is required to deploy — with no keys
 * configured, BingusAPI.hasTMDBKey()/hasLLMKey() report false and the rest
 * of the app falls back to the local featured.json database or the
 * procedural generator in quizEngine.js.
 * ------------------------------------------------------------------------
 */

const BingusAPI = (() => {

  // ---- CONFIG -------------------------------------------------------------
  // Replace these defaults (or leave blank) — end users can also paste keys
  // into the in-app "API Settings" modal, which writes to localStorage and
  // always takes priority over the hardcoded values below. Never commit a
  // real key here if this repo is public; use the modal instead.
  const CONFIG = {
    TMDB_API_KEY: "",              // e.g. "a1b2c3d4e5f6..."
    TMDB_BASE_URL: "https://api.themoviedb.org/3",
    TMDB_IMAGE_BASE: "https://image.tmdb.org/t/p/w500",
    LLM_API_KEY: "",
    LLM_ENDPOINT: "https://api.openai.com/v1/chat/completions",
  };

  const LS_KEYS = {
    tmdb: "bingus_tmdb_key",
    llm: "bingus_llm_key",
    llmEndpoint: "bingus_llm_endpoint",
  };

  // ---- key management -------------------------------------------------
  function getTMDBKey() {
    return localStorage.getItem(LS_KEYS.tmdb) || CONFIG.TMDB_API_KEY || "";
  }
  function getLLMKey() {
    return localStorage.getItem(LS_KEYS.llm) || CONFIG.LLM_API_KEY || "";
  }
  function getLLMEndpoint() {
    return localStorage.getItem(LS_KEYS.llmEndpoint) || CONFIG.LLM_ENDPOINT;
  }
  function setKeys({ tmdb, llm, llmEndpoint }) {
    if (tmdb !== undefined) localStorage.setItem(LS_KEYS.tmdb, tmdb);
    if (llm !== undefined) localStorage.setItem(LS_KEYS.llm, llm);
    if (llmEndpoint !== undefined) localStorage.setItem(LS_KEYS.llmEndpoint, llmEndpoint);
  }
  function clearKeys() {
    Object.values(LS_KEYS).forEach((k) => localStorage.removeItem(k));
  }
  function hasTMDBKey() { return !!getTMDBKey(); }
  function hasLLMKey() { return !!getLLMKey(); }

  // ---- auth style detection ---------------------------------------------
  // TMDB supports two key formats:
  //   • a v3 "API Key" — a flat 32-character hex string, sent as the
  //     ?api_key= query param.
  //   • a v4 "Read Access Token" — a long JWT that always starts with
  //     "eyJ" and runs well past 40 characters, sent as a Bearer header.
  // We detect which one the user pasted purely by length/shape so either
  // works automatically with no extra configuration.
  function isV4ReadToken(key) {
    const trimmed = (key || "").trim();
    return trimmed.length > 40 || trimmed.startsWith("eyJ");
  }

  // ---- low-level fetch helper ------------------------------------------
  async function tmdbFetch(path, params = {}) {
    const key = (getTMDBKey() || "").trim();
    if (!key) throw new Error("NO_TMDB_KEY");
    const useBearer = isV4ReadToken(key);

    const url = new URL(CONFIG.TMDB_BASE_URL + path);
    if (!useBearer) url.searchParams.set("api_key", key); // 32-char v3 key
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

    const headers = { Accept: "application/json" };
    if (useBearer) headers.Authorization = `Bearer ${key}`; // v4 read access token

    const res = await fetch(url.toString(), { headers });
    if (!res.ok) throw new Error(`TMDB_ERROR_${res.status}`);
    return res.json();
  }

  // Builds the exact poster URL TMDB expects for any poster_path TMDB
  // returns: https://image.tmdb.org/t/p/w500${poster_path}. Falls back to
  // a clean placehold.co card (used only until the onerror handler in
  // app.js's cinema-ticket placeholder kicks in, or when nothing is found).
  function imageUrl(posterPath, fallbackText) {
    if (posterPath) return `${CONFIG.TMDB_IMAGE_BASE}${posterPath}`;
    const label = encodeURIComponent(fallbackText || "Bingus");
    return `https://placehold.co/500x750/15131d/c9b8ff?text=${label}`;
  }

  // ---- search: multi (movie + tv) ---------------------------------------
  async function searchTitles(query) {
    if (!query || !query.trim()) return [];
    if (!hasTMDBKey()) return []; // caller falls back to local featured.json search
    try {
      const data = await tmdbFetch("/search/multi", { query, include_adult: "false" });
      return (data.results || [])
        .filter((r) => r.media_type === "movie" || r.media_type === "tv")
        .slice(0, 8)
        .map((r) => ({
          id: `tmdb-${r.media_type}-${r.id}`,
          tmdbId: r.id,
          title: r.title || r.name,
          year: (r.release_date || r.first_air_date || "").slice(0, 4),
          type: r.media_type === "tv" ? "series" : "movie",
          poster: imageUrl(r.poster_path, r.title || r.name),
          overview: r.overview || "",
          source: "tmdb",
        }));
    } catch (err) {
      console.warn("Bingus: TMDB search failed, falling back to local data.", err);
      return [];
    }
  }

  // ---- full details for a given tmdb title (movie or tv) ----------------
  async function getDetails(mediaType, tmdbId) {
    const endpoint = mediaType === "series" ? "tv" : "movie";
    const data = await tmdbFetch(`/${endpoint}/${tmdbId}`, { append_to_response: "credits" });
    const cast = (data.credits?.cast || []).slice(0, 8).map((c) => ({ name: c.name, character: c.character }));
    const director =
      mediaType === "series"
        ? (data.created_by || [])[0]?.name || "Unknown"
        : (data.credits?.crew || []).find((c) => c.job === "Director")?.name || "Unknown";

    return {
      title: data.title || data.name,
      year: (data.release_date || data.first_air_date || "").slice(0, 4),
      overview: data.overview || "",
      poster: imageUrl(data.poster_path, data.title || data.name),
      director,
      cast,
      genres: (data.genres || []).map((g) => g.name),
      runtime: data.runtime || data.episode_run_time?.[0] || null,
      seasons: mediaType === "series" ? (data.seasons || []).filter((s) => s.season_number > 0) : null,
      tagline: data.tagline || "",
    };
  }

  // ---- season details (episode names/overviews) for TV ------------------
  async function getSeasonDetails(tmdbId, seasonNumber) {
    const data = await tmdbFetch(`/tv/${tmdbId}/season/${seasonNumber}`);
    return {
      name: data.name,
      episodes: (data.episodes || []).map((e) => ({
        name: e.name,
        overview: e.overview,
        episodeNumber: e.episode_number,
      })),
    };
  }

  // ---- optional LLM hook for deep, plot-specific trivia ------------------
  // Works with any OpenAI-/Anthropic-compatible chat-completions style
  // endpoint the user configures. If this fails or no key is set, the
  // caller (quizEngine.js) silently falls back to procedural generation.
  async function generateLLMQuestions({ title, year, overview, mediaType, difficulty, count }) {
    const key = getLLMKey();
    if (!key) throw new Error("NO_LLM_KEY");

    const prompt = `Create ${count} multiple-choice trivia questions (4 options each, one correct) about the ${
      mediaType === "series" ? "TV series" : "movie"
    } "${title}" (${year}). Difficulty: ${difficulty}. Base questions on plot, characters, and setting.
Context: ${overview}
Respond ONLY with a JSON array, no prose, no markdown fences, in this exact shape:
[{"q":"...","options":["...","...","...","..."],"answer":0,"fact":"one short sentence explaining the correct answer"}]`;

    const res = await fetch(getLLMEndpoint(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.8,
      }),
    });

    if (!res.ok) throw new Error(`LLM_ERROR_${res.status}`);
    const data = await res.json();
    const text =
      data.choices?.[0]?.message?.content || // OpenAI-style
      data.content?.[0]?.text || // Anthropic-style
      "";
    const cleaned = text.replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed) || !parsed.length) throw new Error("LLM_BAD_SHAPE");
    return parsed;
  }

  return {
    CONFIG,
    getTMDBKey,
    getLLMKey,
    getLLMEndpoint,
    setKeys,
    clearKeys,
    hasTMDBKey,
    hasLLMKey,
    imageUrl,
    searchTitles,
    getDetails,
    getSeasonDetails,
    generateLLMQuestions,
  };
})();
