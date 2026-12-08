/**
 * quizEngine.js — Bingus!
 * ------------------------------------------------------------------------
 * The dual-mode quiz engine described in the brief:
 *   1. Rich local database (data/featured.json) — instant, zero-key.
 *   2. Dynamic path for any searched title — tries an optional LLM for
 *      deep plot-specific questions, and if that's unavailable, builds
 *      accurate procedural questions straight from TMDB metadata
 *      (cast, director, year, episode counts, tagline). Never throws an
 *      empty quiz: every path pads out to the requested question count.
 * ------------------------------------------------------------------------
 */

const QuizEngine = (() => {

  const POINTS_BY_DIFFICULTY = { casual: 100, cinephile: 150, hardcore: 200 };
  const TIME_BONUS_MAX = 50;

  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Shuffle a question's options while keeping track of the correct index.
  function shuffleOptions(question) {
    const correctText = question.options[question.answer];
    const options = shuffle(question.options);
    return { ...question, options, answer: options.indexOf(correctText) };
  }

  // -------------------------------------------------------------------
  // Procedural fallback: builds factual, always-available MCQs purely
  // from metadata — used for (a) padding a title that doesn't have
  // enough hand-written questions, and (b) any TMDB-backed title with
  // no LLM key configured.
  // -------------------------------------------------------------------
  function buildProceduralQuestions(meta, howMany) {
    const pool = [];
    const decoyYears = [meta.year - 2, meta.year - 1, meta.year + 1, meta.year + 3].filter((y) => y > 1900);

    if (meta.year) {
      pool.push({
        q: `What year did "${meta.title}" first release?`,
        options: shuffle([String(meta.year), ...decoyYears.slice(0, 3).map(String)]),
        answer: 0,
        fact: `"${meta.title}" premiered in ${meta.year}.`,
      });
      pool[pool.length - 1].answer = pool[pool.length - 1].options.indexOf(String(meta.year));
    }

    if (meta.director && meta.director !== "Unknown") {
      const decoys = ["Christopher Nolan", "Greta Gerwig", "Bong Joon-ho", "Denis Villeneuve", "Taika Waititi"].filter(
        (d) => d !== meta.director
      );
      const options = shuffle([meta.director, ...shuffle(decoys).slice(0, 3)]);
      pool.push({
        q: `Who directed (or created) "${meta.title}"?`,
        options,
        answer: options.indexOf(meta.director),
        fact: `${meta.director} directed "${meta.title}".`,
      });
    }

    if (meta.genres && meta.genres.length) {
      const mainGenre = meta.genres[0];
      const decoyGenres = ["Horror", "Romance", "Documentary", "Musical", "Western"].filter((g) => g !== mainGenre);
      const options = shuffle([mainGenre, ...shuffle(decoyGenres).slice(0, 3)]);
      pool.push({
        q: `Which genre best describes "${meta.title}"?`,
        options,
        answer: options.indexOf(mainGenre),
        fact: `"${meta.title}" is classified primarily as ${mainGenre}.`,
      });
    }

    if (meta.cast && meta.cast.length) {
      const lead = meta.cast[0];
      const decoyNames = ["Timothée Chalamet", "Zendaya", "Michael B. Jordan", "Florence Pugh", "Pedro Pascal"].filter(
        (n) => n !== lead.name
      );
      const options = shuffle([lead.name, ...shuffle(decoyNames).slice(0, 3)]);
      pool.push({
        q: `Which actor plays ${lead.character ? `"${lead.character}" in` : "a lead role in"} "${meta.title}"?`,
        options,
        answer: options.indexOf(lead.name),
        fact: `${lead.name} plays ${lead.character || "a lead role"} in "${meta.title}".`,
      });
      if (meta.cast[1]) {
        const second = meta.cast[1];
        const opts2 = shuffle([second.name, ...shuffle(decoyNames).slice(0, 3)]);
        pool.push({
          q: `Which actor plays ${second.character ? `"${second.character}" in` : "a supporting role in"} "${meta.title}"?`,
          options: opts2,
          answer: opts2.indexOf(second.name),
          fact: `${second.name} plays ${second.character || "a supporting role"} in "${meta.title}".`,
        });
      }
    }

    if (meta.seasonCount) {
      const decoys = [meta.seasonCount + 1, Math.max(1, meta.seasonCount - 1), meta.seasonCount + 2].map(String);
      const options = shuffle([String(meta.seasonCount), ...decoys]);
      pool.push({
        q: `How many seasons does "${meta.title}" have (at time of writing)?`,
        options,
        answer: options.indexOf(String(meta.seasonCount)),
        fact: `"${meta.title}" has ${meta.seasonCount} season${meta.seasonCount === 1 ? "" : "s"}.`,
      });
    }

    if (meta.runtime) {
      const decoys = [meta.runtime - 20, meta.runtime + 15, meta.runtime + 35].map(String);
      const options = shuffle([String(meta.runtime), ...decoys]);
      pool.push({
        q: `Roughly how long (in minutes) is "${meta.title}"?`,
        options,
        answer: options.indexOf(String(meta.runtime)),
        fact: `"${meta.title}" runs about ${meta.runtime} minutes.`,
      });
    }

    if (meta.tagline) {
      pool.push({
        q: `Which tagline belongs to "${meta.title}"?`,
        options: shuffle([
          meta.tagline,
          "Nothing is as it seems.",
          "Some stories never end.",
          "Every legend has a beginning.",
        ]),
        answer: 0, // recomputed below
        fact: `The tagline for "${meta.title}" is: "${meta.tagline}"`,
      });
      const last = pool[pool.length - 1];
      last.answer = last.options.indexOf(meta.tagline);
    }

    pool.push({
      q: `What type of title is "${meta.title}"?`,
      options: shuffle(["Movie", "TV Series", "Documentary short", "Stage play"]),
      answer: 0,
      fact: `"${meta.title}" is a ${meta.mediaType === "series" ? "TV series" : "movie"}.`,
    });
    pool[pool.length - 1].answer = pool[pool.length - 1].options.indexOf(
      meta.mediaType === "series" ? "TV Series" : "Movie"
    );

    // Pad by recombining/repeating with slight rephrase if we still fall short
    // (keeps the quiz always playable even for very sparse metadata).
    while (pool.length < howMany && pool.length > 0) {
      const base = pool[pool.length % pool.length];
      pool.push({ ...base, q: base.q });
    }

    return shuffle(pool).slice(0, howMany);
  }

  // -------------------------------------------------------------------
  // Local path: pull from featured.json's hand-crafted question bank.
  // -------------------------------------------------------------------
  function buildFromLocal(title, count) {
    const bank = shuffle(title.questions);
    let picked = bank.slice(0, count);
    if (picked.length < count) {
      const filler = buildProceduralQuestions(
        {
          title: title.title,
          year: title.year,
          director: title.director,
          genres: title.genres,
          mediaType: title.type,
          seasonCount: title.seasons || null,
          tagline: title.tagline,
        },
        count - picked.length
      );
      picked = picked.concat(filler);
    }
    return picked.map(shuffleOptions);
  }

  // -------------------------------------------------------------------
  // Dynamic path: searched title backed by TMDB (+ optional LLM).
  // -------------------------------------------------------------------
  async function buildFromDynamic(title, config) {
    let details;
    try {
      details = await BingusAPI.getDetails(title.type, title.tmdbId);
    } catch (err) {
      console.warn("Bingus: TMDB detail fetch failed, using search snippet only.", err);
      details = { title: title.title, year: title.year, overview: title.overview, director: "Unknown", cast: [], genres: [] };
    }

    const meta = {
      title: details.title || title.title,
      year: Number(details.year || title.year) || null,
      director: details.director,
      cast: details.cast,
      genres: details.genres,
      mediaType: title.type,
      seasonCount: details.seasons ? details.seasons.length : null,
      runtime: details.runtime,
      tagline: details.tagline,
    };

    // Try the LLM hook first for deep, plot-specific questions.
    if (BingusAPI.hasLLMKey()) {
      try {
        const llmQs = await BingusAPI.generateLLMQuestions({
          title: meta.title,
          year: meta.year,
          overview: details.overview,
          mediaType: title.type,
          difficulty: config.difficulty,
          count: config.count,
        });
        const cleaned = llmQs
          .filter((q) => q.q && Array.isArray(q.options) && q.options.length === 4 && typeof q.answer === "number")
          .slice(0, config.count);
        if (cleaned.length >= config.count) {
          return cleaned.map(shuffleOptions);
        }
        // partial result — pad the remainder procedurally
        const padded = cleaned.concat(buildProceduralQuestions(meta, config.count - cleaned.length));
        return padded.map(shuffleOptions);
      } catch (err) {
        console.warn("Bingus: LLM question generation failed, using procedural fallback.", err);
      }
    }

    // Procedural fallback, built entirely from TMDB metadata.
    return buildProceduralQuestions(meta, config.count).map(shuffleOptions);
  }

  // -------------------------------------------------------------------
  // Public: build a full quiz for any title + chosen configuration.
  // title.source === "local" | "tmdb" | "manual"
  // -------------------------------------------------------------------
  async function buildQuiz(title, config) {
    if (title.source === "local") {
      return buildFromLocal(title, config.count);
    }
    if (title.source === "tmdb") {
      return buildFromDynamic(title, config);
    }
    // "manual": typed a title with no TMDB key and no local match —
    // degrade gracefully instead of crashing or showing a blank screen.
    return buildProceduralQuestions(
      { title: title.title, year: title.year || null, mediaType: title.type || "movie", genres: [], cast: [] },
      config.count
    ).map(shuffleOptions);
  }

  // -------------------------------------------------------------------
  // Scoring
  // -------------------------------------------------------------------
  function pointsForAnswer({ difficulty, streak, timeLeftRatio, timerEnabled }) {
    const base = POINTS_BY_DIFFICULTY[difficulty] || 100;
    const multiplier = streak >= 4 ? 3 : streak >= 2 ? 2 : 1;
    const timeBonus = timerEnabled && typeof timeLeftRatio === "number" ? Math.round(TIME_BONUS_MAX * Math.max(0, timeLeftRatio)) : 0;
    return { total: base * multiplier + timeBonus, base, multiplier, timeBonus };
  }

  function rankForAccuracy(pct) {
    if (pct >= 85) return "Oscar Winner";
    if (pct >= 60) return "Lead Director";
    if (pct >= 40) return "Script Supervisor";
    return "Extra";
  }

  return { buildQuiz, pointsForAnswer, rankForAccuracy, shuffle };
})();
