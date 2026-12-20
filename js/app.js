/**
 * app.js — Bingus!
 * ------------------------------------------------------------------------
 * UI orchestration: home screen (search + featured grid + genre pills),
 * the quiz configurator drawer, the gameplay screen (timer, scoring,
 * streaks, keyboard shortcuts, sound), and the results screen (review
 * accordion + shareable score string). Talks to BingusAPI for network
 * calls and QuizEngine for question generation/scoring — this file owns
 * state and DOM only.
 * ------------------------------------------------------------------------
 */

(() => {
  "use strict";

  // ======================================================================
  // STATE
  // ======================================================================
  const state = {
    featured: [],                 // loaded from data/featured.json
    activeGenre: "all",
    selectedTitle: null,          // the title object chosen in the drawer
    availableSeasons: [],         // [{ value: "all"|number, label }]
    config: { season: "all", difficulty: "casual", count: 10, timer: true },
    quiz: {
      questions: [],
      index: 0,
      score: 0,
      streak: 0,
      maxStreak: 0,
      correctCount: 0,
      log: [],                    // per-question review entries
      timerHandle: null,
      timeLeft: 20,
    },
    muted: localStorage.getItem("bingus_muted") === "true",
  };

  // ======================================================================
  // DOM SHORTHAND
  // ======================================================================
  const $ = (id) => document.getElementById(id);
  const els = {
    homeLink: $("homeLink"),
    muteToggle: $("muteToggle"),
    muteIconOn: $("muteIconOn"),
    muteIconOff: $("muteIconOff"),
    apiSettingsBtn: $("apiSettingsBtn"),
    statsBtn: $("statsBtn"),
    searchBtn: $("searchBtn"),

    screenHome: $("screen-home"),
    screenQuiz: $("screen-quiz"),
    screenResults: $("screen-results"),

    searchInput: $("searchInput"),
    searchResults: $("searchResults"),
    genrePills: $("genrePills"),
    featuredGrid: $("featuredGrid"),

    configBackdrop: $("configBackdrop"),
    configDrawer: $("configDrawer"),
    configPoster: $("configPoster"),
    configPosterFallback: $("configPosterFallback"),
    configPosterFallbackTitle: $("configPosterFallbackTitle"),
    configType: $("configType"),
    configTitle: $("configTitle"),
    configClose: $("configClose"),
    seasonField: $("seasonField"),
    seasonChips: $("seasonChips"),
    difficultyChips: $("difficultyChips"),
    countChips: $("countChips"),
    timerToggle: $("timerToggle"),
    configHint: $("configHint"),
    startQuizBtn: $("startQuizBtn"),

    hudPoster: $("hudPoster"),
    hudPosterFallback: $("hudPosterFallback"),
    hudPosterFallbackTitle: $("hudPosterFallbackTitle"),
    hudTitle: $("hudTitle"),
    progressBar: $("progressBar"),
    progressCheckpoints: $("progressCheckpoints"),
    progressPaw: $("progressPaw"),
    progressText: $("progressText"),
    scoreValue: $("scoreValue"),
    streakBadge: $("streakBadge"),
    streakValue: $("streakValue"),
    timerRing: $("timerRing"),
    timerFg: $("timerFg"),
    timerText: $("timerText"),
    questionText: $("questionText"),
    answersWrap: $("answersWrap"),
    feedback: $("feedback"),
    feedbackFact: $("feedbackFact"),
    nextBtn: $("nextBtn"),

    rankTitle: $("rankTitle"),
    finalScoreValue: $("finalScoreValue"),
    accuracyValue: $("accuracyValue"),
    streakMaxValue: $("streakMaxValue"),
    correctValue: $("correctValue"),
    reviewAccordion: $("reviewAccordion"),
    playAnotherBtn: $("playAnotherBtn"),
    retryBtn: $("retryBtn"),
    shareBtn: $("shareBtn"),

    apiModalBackdrop: $("apiModalBackdrop"),
    apiModal: $("apiModal"),
    apiModalClose: $("apiModalClose"),
    apiModalSave: $("apiModalSave"),
    apiModalClear: $("apiModalClear"),
    tmdbKeyInput: $("tmdbKeyInput"),
    llmKeyInput: $("llmKeyInput"),
    llmEndpointInput: $("llmEndpointInput"),

    toast: $("toast"),
    quizLoading: $("quizLoading"),
  };

  const TIMER_SECONDS = 20;
  const RING_CIRCUMFERENCE = 2 * Math.PI * 21;

  // ======================================================================
  // SOUND — tiny Web Audio synthesizer, no external assets
  // ======================================================================
  const Sound = (() => {
    let ctx = null;
    function ensureCtx() {
      if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
      return ctx;
    }
    function tone(freq, duration, type = "sine", gainPeak = 0.08, delay = 0) {
      if (state.muted) return;
      const c = ensureCtx();
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, c.currentTime + delay);
      gain.gain.linearRampToValueAtTime(gainPeak, c.currentTime + delay + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + delay + duration);
      osc.connect(gain).connect(c.destination);
      osc.start(c.currentTime + delay);
      osc.stop(c.currentTime + delay + duration + 0.02);
    }
    // A tiny pitch-glide "meow" — a sine sweeping from startFreq up (or down)
    // to endFreq, used for the cat-themed correct/wrong/mute sound easter eggs.
    function meow(startFreq, endFreq, duration, gainPeak = 0.07, delay = 0) {
      if (state.muted) return;
      const c = ensureCtx();
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(startFreq, c.currentTime + delay);
      osc.frequency.exponentialRampToValueAtTime(endFreq, c.currentTime + delay + duration * 0.55);
      osc.frequency.exponentialRampToValueAtTime(Math.max(60, startFreq * 0.85), c.currentTime + delay + duration);
      gain.gain.setValueAtTime(0, c.currentTime + delay);
      gain.gain.linearRampToValueAtTime(gainPeak, c.currentTime + delay + 0.035);
      gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + delay + duration);
      osc.connect(gain).connect(c.destination);
      osc.start(c.currentTime + delay);
      osc.stop(c.currentTime + delay + duration + 0.02);
    }
    return {
      correct() { tone(880, 0.07, "sine", 0.05); meow(620, 1040, 0.16, 0.06, 0.05); },
      wrong() { meow(420, 230, 0.26, 0.06); },
      tick() { tone(1000, 0.04, "square", 0.02); },
      select() { tone(420, 0.05, "triangle", 0.05); },
      finish() { tone(523, 0.12, "sine", 0.08); tone(659, 0.12, "sine", 0.08, 0.1); tone(784, 0.2, "sine", 0.08, 0.2); meow(700, 1200, 0.22, 0.05, 0.28); },
      // "kitty pop" — a bright double-chirp played when a streak multiplier kicks in
      streak() { tone(900, 0.06, "square", 0.045); meow(760, 1280, 0.14, 0.05, 0.05); },
      // confirmation chirp played when sound is turned back on
      unmute() { meow(500, 820, 0.14, 0.06); },
    };
  })();

  // ======================================================================
  // TOAST
  // ======================================================================
  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    requestAnimationFrame(() => els.toast.classList.add("toast--show"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove("toast--show");
      setTimeout(() => (els.toast.hidden = true), 200);
    }, 2600);
  }

  // ======================================================================
  // INIT
  // ======================================================================
  async function init() {
    applyMuteIcon();
    try {
      const res = await fetch("data/featured.json");
      state.featured = await res.json();
    } catch (err) {
      console.error("Bingus: could not load data/featured.json", err);
      state.featured = [];
      showToast("Couldn't load the featured title library.");
    }
    renderFeaturedGrid();
    bindGlobalEvents();
    enhanceFeaturedPosters(); // fire-and-forget: swap in real TMDB posters if a key is configured
  }

  // ======================================================================
  // HOME — featured grid + genre pills
  // ======================================================================
  function renderFeaturedGrid() {
    els.featuredGrid.innerHTML = "";
    state.featured.forEach((title) => {
      const card = document.createElement("div");
      card.className = "card";
      card.dataset.genres = title.genres.join(",");
      card.dataset.type = title.type;
      card.innerHTML = `
        <div class="card__poster-wrap">
          <img class="card__poster" data-title-id="${title.id}" src="${title.poster}" alt="${escapeHtml(
        title.title
      )} poster" loading="lazy" onerror="this.style.display='none'; this.nextElementSibling.hidden=false;" />
          <div class="poster-fallback poster-fallback--card" hidden>
            <span class="poster-fallback__icon">🐱</span>
            <span class="poster-fallback__title">${escapeHtml(title.title)}</span>
          </div>
          <span class="card__badge card__badge--${title.type}">${title.type === "series" ? "Series" : "Movie"}</span>
          <div class="card__play"><div class="card__play-btn">${playIconSvg()}</div></div>
        </div>
        <div class="card__body">
          <div class="card__title">${escapeHtml(title.title)}</div>
          <div class="card__year">${title.year}</div>
        </div>`;
      card.addEventListener("click", () => openConfigurator({ ...title, source: "local" }));
      els.featuredGrid.appendChild(card);
    });
    applyGenreFilter();
  }

  // On first load, swap each featured title's placeholder poster for a real
  // TMDB poster (https://image.tmdb.org/t/p/w500${poster_path}) by searching
  // TMDB for the title. Silently does nothing if no TMDB key is configured,
  // or if a particular title can't be matched — the placeholder (or the
  // onerror cinema-ticket fallback) always covers the gap.
  async function enhanceFeaturedPosters() {
    if (!BingusAPI.hasTMDBKey()) return;
    await Promise.all(
      state.featured.map(async (title) => {
        try {
          const matches = await BingusAPI.searchTitles(title.title);
          const best = matches.find((m) => m.type === title.type && m.poster) || matches.find((m) => m.poster);
          if (!best) return;
          title.poster = best.poster;
          const img = els.featuredGrid.querySelector(`.card__poster[data-title-id="${title.id}"]`);
          if (!img) return;
          img.style.display = "";
          const fallback = img.nextElementSibling;
          if (fallback && fallback.classList.contains("poster-fallback")) fallback.hidden = true;
          img.src = best.poster;
        } catch (err) {
          console.warn(`Bingus: couldn't fetch a live poster for "${title.title}".`, err);
        }
      })
    );
  }

  function playIconSvg() {
    return `<svg viewBox="0 0 24 24" width="18" height="18" fill="#fff"><path d="M8 5v14l11-7z"/></svg>`;
  }

  function applyGenreFilter() {
    const cards = [...els.featuredGrid.children];
    cards.forEach((card) => {
      const genres = card.dataset.genres.split(",");
      const type = card.dataset.type;
      const match =
        state.activeGenre === "all" ||
        genres.includes(state.activeGenre) ||
        (state.activeGenre === "movie" && type === "movie") ||
        (state.activeGenre === "series" && type === "series");
      card.classList.toggle("card--hidden", !match);
    });
  }

  function bindGenrePills() {
    els.genrePills.addEventListener("click", (e) => {
      const btn = e.target.closest(".pill");
      if (!btn) return;
      [...els.genrePills.children].forEach((p) => p.classList.remove("pill--active"));
      btn.classList.add("pill--active");
      state.activeGenre = btn.dataset.genre;
      applyGenreFilter();
    });
  }

  // ======================================================================
  // SEARCH — instant local match + optional TMDB augmentation
  // ======================================================================
  let searchDebounce = null;
  function bindSearch() {
    els.searchInput.addEventListener("input", () => {
      const query = els.searchInput.value.trim();
      clearTimeout(searchDebounce);
      if (!query) {
        els.searchResults.hidden = true;
        return;
      }
      searchDebounce = setTimeout(() => runSearch(query), 220);
    });

    document.addEventListener("click", (e) => {
      if (!document.getElementById("searchbar").contains(e.target)) {
        els.searchResults.hidden = true;
      }
    });

    els.searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        triggerSearchGo();
      }
    });

    els.searchBtn.addEventListener("click", () => {
      const query = els.searchInput.value.trim();
      if (!query) {
        els.searchInput.focus();
        return;
      }
      if (els.searchResults.hidden) {
        // No results rendered yet for this query — run the search first,
        // then act as if the person pressed Enter once results are in.
        runSearch(query).then(triggerSearchGo);
      } else {
        triggerSearchGo();
      }
    });
  }

  // Shared by the Enter key and the chunky "Search" button: pick the
  // top visible result, or fall back to a manual/typed title.
  function triggerSearchGo() {
    const first = els.searchResults.querySelector(".search-result");
    if (first) first.click();
    else if (els.searchInput.value.trim()) openManualTitle(els.searchInput.value.trim());
  }

  async function runSearch(query) {
    const localMatches = state.featured
      .filter((t) => t.title.toLowerCase().includes(query.toLowerCase()))
      .map((t) => ({ ...t, source: "local" }));

    renderSearchResults(localMatches, query, true);

    if (BingusAPI.hasTMDBKey()) {
      const tmdbMatches = await BingusAPI.searchTitles(query);
      // Drop TMDB duplicates of anything we already have locally.
      const filtered = tmdbMatches
        .filter((m) => !localMatches.some((l) => l.title.toLowerCase() === m.title.toLowerCase()))
        .map((t) => ({ ...t, source: "tmdb" }));
      renderSearchResults(localMatches.concat(filtered), query, false);
    }
  }

  function renderSearchResults(matches, query, stillLoadingRemote) {
    els.searchResults.hidden = false;
    els.searchResults.innerHTML = "";

    if (!matches.length && !stillLoadingRemote) {
      els.searchResults.innerHTML = `<div class="search-result__empty">No matches yet — <span class="search-result__custom">press Enter to build a quiz for &ldquo;${escapeHtml(
        query
      )}&rdquo;</span> using live metadata.</div>`;
      return;
    }
    if (!matches.length) {
      els.searchResults.innerHTML = `<div class="search-result__empty">Searching&hellip;</div>`;
      return;
    }

    matches.forEach((m) => {
      const row = document.createElement("div");
      row.className = "search-result";
      row.innerHTML = `
        <img src="${m.poster}" alt="" onerror="this.style.display='none'; this.nextElementSibling.hidden=false;" />
        <div class="poster-fallback poster-fallback--thumb" hidden title="${escapeHtml(m.title)}">
          <span class="poster-fallback__icon">🐱</span>
        </div>
        <div class="search-result__meta">
          <span class="search-result__title">${escapeHtml(m.title)}</span>
          <span class="search-result__sub">${m.year || ""} · ${m.type === "series" ? "Series" : "Movie"}${
        m.source === "tmdb" ? " · live" : ""
      }</span>
        </div>`;
      row.addEventListener("click", () => {
        els.searchResults.hidden = true;
        els.searchInput.value = "";
        openConfigurator(m);
      });
      els.searchResults.appendChild(row);
    });
  }

  // Typed a title with no TMDB key and no local match — still playable,
  // via QuizEngine's procedural "manual" path.
  function openManualTitle(rawTitle) {
    els.searchResults.hidden = true;
    els.searchInput.value = "";
    openConfigurator({
      id: `manual-${rawTitle.toLowerCase().replace(/\s+/g, "-")}`,
      title: rawTitle,
      year: null,
      type: "movie",
      poster: BingusAPI.imageUrl(null, rawTitle),
      source: "manual",
    });
    if (!BingusAPI.hasTMDBKey()) {
      showToast("Tip: add a TMDB key in API Settings for richer trivia on any title.");
    }
  }

  // ======================================================================
  // CONFIGURATOR DRAWER
  // ======================================================================
  async function openConfigurator(title) {
    state.selectedTitle = title;
    state.config = { season: "all", difficulty: "casual", count: 10, timer: true };

    els.configPosterFallbackTitle.textContent = title.title;
    els.configPosterFallback.hidden = true;
    els.configPoster.style.display = "";
    els.configPoster.src = title.poster;
    els.configPoster.alt = title.title;
    els.configType.textContent = title.type === "series" ? "TV Series" : "Movie";
    els.configTitle.textContent = title.title;

    resetChipGroup(els.difficultyChips, "diff", "casual");
    resetChipGroup(els.countChips, "count", "10");
    els.timerToggle.checked = true;

    els.configHint.textContent = hintForSource(title);

    // Seasons
    els.seasonField.hidden = title.type !== "series";
    els.seasonChips.innerHTML = "";
    if (title.type === "series") {
      if (title.source === "local" && title.seasons) {
        populateSeasonChips(title.seasons);
      } else if (title.source === "tmdb") {
        els.seasonChips.innerHTML = `<span class="search-result__sub">Loading seasons&hellip;</span>`;
        try {
          const details = await BingusAPI.getDetails("series", title.tmdbId);
          populateSeasonChips(details.seasons ? details.seasons.length : 1);
        } catch {
          populateSeasonChips(1);
        }
      } else {
        populateSeasonChips(1);
      }
    }

    els.configBackdrop.hidden = false;
    els.configDrawer.hidden = false;
    els.configDrawer.setAttribute("aria-hidden", "false");
  }

  function hintForSource(title) {
    if (title.source === "local") return "Playing from Bingus' hand-crafted trivia bank — works instantly, no API key needed.";
    if (title.source === "tmdb")
      return BingusAPI.hasLLMKey()
        ? "Questions will be generated by your configured LLM, grounded in live TMDB metadata."
        : "Questions will be procedurally built from live TMDB metadata (cast, crew, release info).";
    return "No TMDB key configured — Bingus will build a lighter quiz from the title alone. Add a TMDB key in API Settings for deeper questions.";
  }

  function populateSeasonChips(seasonCount) {
    els.seasonChips.innerHTML = "";
    const all = makeChip("All Seasons", "all", true);
    els.seasonChips.appendChild(all);
    for (let i = 1; i <= seasonCount; i++) {
      els.seasonChips.appendChild(makeChip(`Season ${i}`, String(i), false));
    }
    els.seasonChips.querySelectorAll(".chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        els.seasonChips.querySelectorAll(".chip").forEach((c) => c.classList.remove("chip--active"));
        chip.classList.add("chip--active");
        state.config.season = chip.dataset.season;
      });
    });
  }
  function makeChip(label, value, active) {
    const chip = document.createElement("button");
    chip.className = "chip" + (active ? " chip--active" : "");
    chip.textContent = label;
    chip.dataset.season = value;
    return chip;
  }

  function resetChipGroup(container, key, defaultValue) {
    [...container.children].forEach((chip) => {
      const val = chip.dataset[key];
      chip.classList.toggle("chip--active", val === defaultValue);
    });
  }

  function closeConfigurator() {
    els.configBackdrop.hidden = true;
    els.configDrawer.hidden = true;
    els.configDrawer.setAttribute("aria-hidden", "true");
  }

  function bindConfigurator() {
    els.configClose.addEventListener("click", closeConfigurator);
    els.configBackdrop.addEventListener("click", closeConfigurator);

    els.difficultyChips.addEventListener("click", (e) => {
      const chip = e.target.closest(".chip");
      if (!chip) return;
      [...els.difficultyChips.children].forEach((c) => c.classList.remove("chip--active"));
      chip.classList.add("chip--active");
      state.config.difficulty = chip.dataset.diff;
    });

    els.countChips.addEventListener("click", (e) => {
      const chip = e.target.closest(".chip");
      if (!chip) return;
      [...els.countChips.children].forEach((c) => c.classList.remove("chip--active"));
      chip.classList.add("chip--active");
      state.config.count = Number(chip.dataset.count);
    });

    els.timerToggle.addEventListener("change", () => {
      state.config.timer = els.timerToggle.checked;
    });

    els.startQuizBtn.addEventListener("click", startQuiz);
  }

  // ======================================================================
  // QUIZ LIFECYCLE
  // ======================================================================
  async function startQuiz() {
    closeConfigurator();
    els.startQuizBtn.disabled = true;
    els.startQuizBtn.textContent = "Building quiz…";

    let questions;
    // Show the cat-director loading card only if question generation (TMDB / LLM) is slow
    const loadingTimer = setTimeout(() => { els.quizLoading.hidden = false; }, 200);
    try {
      questions = await QuizEngine.buildQuiz(state.selectedTitle, state.config);
    } catch (err) {
      console.error("Bingus: quiz build failed", err);
      showToast("Couldn't build that quiz — showing a general trivia set instead.");
      questions = await QuizEngine.buildQuiz({ ...state.selectedTitle, source: "manual" }, state.config);
    } finally {
      clearTimeout(loadingTimer);
      els.quizLoading.hidden = true;
      els.startQuizBtn.disabled = false;
      els.startQuizBtn.textContent = "Play Quiz";
    }

    state.quiz = {
      questions,
      index: 0,
      score: 0,
      streak: 0,
      maxStreak: 0,
      correctCount: 0,
      log: [],
      timerHandle: null,
      timeLeft: TIMER_SECONDS,
    };

    els.hudPosterFallbackTitle.textContent = state.selectedTitle.title;
    els.hudPosterFallback.hidden = true;
    els.hudPoster.style.display = "";
    els.hudPoster.src = state.selectedTitle.poster;
    els.hudTitle.textContent = state.selectedTitle.title;
    els.timerRing.hidden = !state.config.timer;
    buildProgressCheckpoints(questions.length);

    showScreen("quiz");
    renderQuestion();
  }

  function showScreen(name) {
    els.screenHome.hidden = name !== "home";
    els.screenQuiz.hidden = name !== "quiz";
    els.screenResults.hidden = name !== "results";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderQuestion() {
    stopTimer();
    const q = state.quiz.questions[state.quiz.index];
    const total = state.quiz.questions.length;

    els.progressText.textContent = `Question ${state.quiz.index + 1} of ${total}`;
    els.progressBar.style.width = `${(state.quiz.index / total) * 100}%`;
    updateProgressCheckpoints(state.quiz.index);
    els.scoreValue.textContent = state.quiz.score;
    updateStreakBadge();

    els.questionText.textContent = q.q;
    els.answersWrap.innerHTML = "";
    els.feedback.hidden = true;

    const keys = ["A", "B", "C", "D"];
    q.options.forEach((opt, i) => {
      const btn = document.createElement("button");
      btn.className = "answer-btn";
      btn.dataset.index = i;
      btn.innerHTML = `<span class="answer-btn__key">${keys[i]}</span><span class="answer-btn__text">${escapeHtml(opt)}</span><span class="answer-btn__paw" aria-hidden="true">🐾</span>`;
      btn.addEventListener("click", () => handleAnswer(i));
      els.answersWrap.appendChild(btn);
    });

    if (state.config.timer) startTimer();
  }

  function updateStreakBadge() {
    const multiplier = state.quiz.streak >= 4 ? 3 : state.quiz.streak >= 2 ? 2 : 1;
    if (multiplier > 1) {
      els.streakBadge.hidden = false;
      els.streakValue.textContent = `${multiplier}x`;
    } else {
      els.streakBadge.hidden = true;
    }
  }

  // ---- timer -------------------------------------------------------
  function startTimer() {
    state.quiz.timeLeft = TIMER_SECONDS;
    els.timerFg.style.stroke = "var(--violet)";
    renderTimerRing();
    state.quiz.timerHandle = setInterval(() => {
      state.quiz.timeLeft -= 1;
      if (state.quiz.timeLeft <= 5) {
        els.timerFg.style.stroke = "var(--crimson)";
        Sound.tick();
      }
      renderTimerRing();
      if (state.quiz.timeLeft <= 0) {
        stopTimer();
        handleAnswer(-1); // time's up — counts as no answer
      }
    }, 1000);
  }
  function renderTimerRing() {
    els.timerText.textContent = Math.max(0, state.quiz.timeLeft);
    const ratio = Math.max(0, state.quiz.timeLeft / TIMER_SECONDS);
    els.timerFg.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - ratio));
  }
  function stopTimer() {
    if (state.quiz.timerHandle) clearInterval(state.quiz.timerHandle);
    state.quiz.timerHandle = null;
  }

  // ---- answer handling ----------------------------------------------
  function handleAnswer(selectedIndex) {
    stopTimer();
    const q = state.quiz.questions[state.quiz.index];
    const buttons = [...els.answersWrap.children];
    const isCorrect = selectedIndex === q.answer;
    const timeLeftRatio = state.config.timer ? state.quiz.timeLeft / TIMER_SECONDS : 0;

    buttons.forEach((btn, i) => {
      btn.disabled = true;
      if (i === selectedIndex) btn.classList.add("answer-btn--picked"); // lights up the tiny paw print
      if (i === q.answer) btn.classList.add("answer-btn--correct");
      else if (i === selectedIndex) btn.classList.add("answer-btn--wrong");
      else btn.classList.add("answer-btn--dim");
    });

    let pointsInfo = { total: 0 };
    if (isCorrect) {
      state.quiz.streak += 1;
      state.quiz.maxStreak = Math.max(state.quiz.maxStreak, state.quiz.streak);
      state.quiz.correctCount += 1;
      pointsInfo = QuizEngine.pointsForAnswer({
        difficulty: state.config.difficulty,
        streak: state.quiz.streak,
        timeLeftRatio,
        timerEnabled: state.config.timer,
      });
      state.quiz.score += pointsInfo.total;
      Sound.correct();
      // streak milestones (2x and 3x multiplier kicks in) get an extra kitty pop
      if (state.quiz.streak === 2 || state.quiz.streak === 4) setTimeout(() => Sound.streak(), 260);
    } else {
      state.quiz.streak = 0;
      Sound.wrong();
    }

    updateStreakBadge();
    els.scoreValue.textContent = state.quiz.score;
    els.progressBar.style.width = `${((state.quiz.index + 1) / state.quiz.questions.length) * 100}%`;
    updateProgressCheckpoints(state.quiz.index + 1);

    state.quiz.log.push({
      question: q.q,
      options: q.options,
      correctIndex: q.answer,
      selectedIndex,
      isCorrect,
      fact: q.fact,
    });

    els.feedbackFact.textContent = isCorrect
      ? `✓ Correct — ${q.fact}${pointsInfo.total ? ` (+${pointsInfo.total} pts)` : ""}`
      : `✕ ${selectedIndex === -1 ? "Time's up!" : "Not quite."} ${q.fact}`;
    els.feedback.hidden = false;
    els.nextBtn.textContent = state.quiz.index + 1 < state.quiz.questions.length ? "Next Question →" : "See Results →";
  }

  function advanceQuestion() {
    state.quiz.index += 1;
    if (state.quiz.index >= state.quiz.questions.length) {
      finishQuiz();
    } else {
      renderQuestion();
    }
  }

  // ---- keyboard shortcuts ---------------------------------------------
  function bindKeyboardShortcuts() {
    document.addEventListener("keydown", (e) => {
      if (els.screenQuiz.hidden) return;
      const tag = document.activeElement.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      if (!els.feedback.hidden) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          advanceQuestion();
        }
        return;
      }

      const keyMap = { 1: 0, 2: 1, 3: 2, 4: 3, a: 0, b: 1, c: 2, d: 3, A: 0, B: 1, C: 2, D: 3 };
      if (e.key in keyMap) {
        const btn = els.answersWrap.children[keyMap[e.key]];
        if (btn && !btn.disabled) {
          Sound.select();
          btn.click();
        }
      }
    });
  }

  // ======================================================================
  // RESULTS
  // ======================================================================
  function finishQuiz() {
    stopTimer();
    Sound.finish();
    const total = state.quiz.questions.length;
    const accuracy = total ? Math.round((state.quiz.correctCount / total) * 100) : 0;

    els.rankTitle.textContent = QuizEngine.rankForAccuracy(accuracy);
    els.finalScoreValue.textContent = state.quiz.score;
    els.accuracyValue.textContent = `${accuracy}%`;
    els.streakMaxValue.textContent = state.quiz.maxStreak;
    els.correctValue.textContent = `${state.quiz.correctCount}/${total}`;

    renderReviewAccordion();
    showScreen("results");
  }

  function renderReviewAccordion() {
    els.reviewAccordion.innerHTML = "";
    state.quiz.log.forEach((entry, i) => {
      const item = document.createElement("div");
      item.className = "accordion-item";
      const yourAnswerText =
        entry.selectedIndex === -1 ? "No answer (time ran out)" : entry.options[entry.selectedIndex];
      item.innerHTML = `
        <div class="accordion-item__head">
          <span class="accordion-item__icon ${entry.isCorrect ? "accordion-item__icon--correct" : "accordion-item__icon--wrong"}">${
        entry.isCorrect ? "✓" : "✕"
      }</span>
          <span class="accordion-item__q">${i + 1}. ${escapeHtml(entry.question)}</span>
          <span class="accordion-item__chevron">▾</span>
        </div>
        <div class="accordion-item__body">
          <div class="accordion-item__body-inner">
            ${
              entry.isCorrect
                ? `<div class="correct-answer">Your answer: ${escapeHtml(yourAnswerText)} ✓</div>`
                : `<div class="your-answer">Your answer: ${escapeHtml(yourAnswerText)}</div>
                   <div class="correct-answer">Correct answer: ${escapeHtml(entry.options[entry.correctIndex])}</div>`
            }
          </div>
        </div>`;
      item.querySelector(".accordion-item__head").addEventListener("click", () => {
        item.classList.toggle("accordion-item--open");
      });
      els.reviewAccordion.appendChild(item);
    });
  }

  function bindResultsActions() {
    els.playAnotherBtn.addEventListener("click", () => {
      showScreen("home");
      els.searchInput.value = "";
    });
    els.retryBtn.addEventListener("click", () => startQuiz());
    els.shareBtn.addEventListener("click", copyShareableResult);
  }

  function copyShareableResult() {
    const total = state.quiz.questions.length;
    // Cat-themed Wordle grid: 🐾 = nailed it, 🐱 = missed it.
    // Bonus flourishes: ✨ for a 3+ streak, 🐟 for an Oscar Winner (85%+) run.
    const accuracy = total ? Math.round((state.quiz.correctCount / total) * 100) : 0;
    const grid = state.quiz.log.map((e) => (e.isCorrect ? "🐾" : "🐱")).join("");
    const flair = `${state.quiz.maxStreak >= 3 ? " ✨" : ""}${accuracy >= 85 ? " 🐟" : ""}`;
    const text = `Bingus! 🐱 ${state.selectedTitle.title}\nScore: ${state.quiz.score} · ${state.quiz.correctCount}/${total} correct · Best streak ${state.quiz.maxStreak}x\n${grid}${flair}`;
    navigator.clipboard
      .writeText(text)
      .then(() => showToast("Copied your result to the clipboard!"))
      .catch(() => showToast("Couldn't copy — your browser may be blocking clipboard access."));
  }

  // ======================================================================
  // API SETTINGS MODAL
  // ======================================================================
  function openApiModal() {
    els.tmdbKeyInput.value = BingusAPI.getTMDBKey();
    els.llmKeyInput.value = BingusAPI.getLLMKey();
    els.llmEndpointInput.value = BingusAPI.getLLMEndpoint();
    els.apiModalBackdrop.hidden = false;
    els.apiModal.hidden = false;
  }
  function closeApiModal() {
    els.apiModalBackdrop.hidden = true;
    els.apiModal.hidden = true;
  }
  function bindApiModal() {
    els.apiSettingsBtn.addEventListener("click", openApiModal);
    els.apiModalClose.addEventListener("click", closeApiModal);
    els.apiModalBackdrop.addEventListener("click", closeApiModal);
    els.apiModalSave.addEventListener("click", () => {
      BingusAPI.setKeys({
        tmdb: els.tmdbKeyInput.value.trim(),
        llm: els.llmKeyInput.value.trim(),
        llmEndpoint: els.llmEndpointInput.value.trim() || BingusAPI.CONFIG.LLM_ENDPOINT,
      });
      closeApiModal();
      showToast("API settings saved to this browser.");
    });
    els.apiModalClear.addEventListener("click", () => {
      BingusAPI.clearKeys();
      els.tmdbKeyInput.value = "";
      els.llmKeyInput.value = "";
      els.llmEndpointInput.value = "";
      showToast("Keys cleared.");
    });
  }

  // ======================================================================
  // MUTE TOGGLE
  // ======================================================================
  function applyMuteIcon() {
    els.muteIconOn.style.display = state.muted ? "none" : "";
    els.muteIconOff.style.display = state.muted ? "" : "none";
  }
  function bindMuteToggle() {
    els.muteToggle.addEventListener("click", () => {
      state.muted = !state.muted;
      localStorage.setItem("bingus_muted", String(state.muted));
      applyMuteIcon();
      if (!state.muted) Sound.unmute(); // happy little mew when sound comes back on
    });
  }

  // ======================================================================
  // MISC EVENT BINDING
  // ======================================================================
  function bindGlobalEvents() {
    bindGenrePills();
    bindSearch();
    bindConfigurator();
    bindKeyboardShortcuts();
    bindResultsActions();
    bindApiModal();
    bindMuteToggle();

    els.homeLink.addEventListener("click", () => showScreen("home"));
    els.nextBtn.addEventListener("click", advanceQuestion);

    els.statsBtn.addEventListener("click", () => {
      showToast("Stats tracking is coming soon — for now, check your score on the results screen!");
    });
  }

  // ======================================================================
  // PROGRESS CHECKPOINTS — little star markers along the quiz progress bar
  // ======================================================================
  function buildProgressCheckpoints(total) {
    els.progressCheckpoints.innerHTML = "";
    for (let i = 0; i < total; i++) {
      const mark = document.createElement("span");
      const isLast = i === total - 1;
      // paw-print stepping stones along the yarn trail, ending in a golden fish-star badge
      mark.className = "checkpoint" + (isLast ? " checkpoint--goal" : "");
      mark.textContent = isLast ? "🐟" : "•";
      els.progressCheckpoints.appendChild(mark);
    }
    updateProgressCheckpoints(0);
  }
  function updateProgressCheckpoints(currentIndex) {
    [...els.progressCheckpoints.children].forEach((mark, i) => {
      mark.classList.toggle("checkpoint--active", i < currentIndex);
      mark.classList.toggle("checkpoint--current", i === currentIndex);
    });
    // slide the little paw badge along the trail toward the fish
    const total = els.progressCheckpoints.children.length || 1;
    const pct = Math.min(100, (currentIndex / total) * 100);
    els.progressPaw.style.left = `${pct}%`;
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  document.addEventListener("DOMContentLoaded", init);
})();
