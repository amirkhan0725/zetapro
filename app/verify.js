// Round verification: the rules that decide whether a Classic or Daily round was really
// played at human speed. One file, used in two places, so the check can never drift from
// the game: the app builds a round's log with it, and the verifier (worker/, a Cloudflare
// Worker) replays the round with it before a score may reach the leaderboard.
//
// A round is named by its key: { kind: 'classic', seed } (a standard round or a challenge),
// { kind: 'classic', set: day } (a challenge that replays a Daily) or { kind: 'daily', day }.
// The problems come from the same seeded generator the game uses (engine.js), so the
// verifier knows every problem and answer without being told.
//
// What this can and cannot do: it stops a script that answers instantly, one that paces
// itself evenly to a believable score, edited answers and replays. A program that imitates
// a person's timing well enough still passes; nothing checked from outside can rule that out.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.ZetaproVerify = factory(root.Engine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  /** The only length a leaderboard round has. */
  const DURATION = 120;
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const MAX_SEED = 0xffffffff;

  /**
   * Where each check draws its line. `fail` rejects the round; `review` holds the score
   * for a person to look at. Times are milliseconds.
   */
  const LIMITS = {
    maxProblems: 400,
    /** A multi-digit answer typed sooner than this after the problem appeared. */
    instantMs: 120,
    /** Quicker than a person reads and types two digits; a few can be luck or a repeat. */
    quickMs: 250,
    quickShareFail: 0.1,
    medianFailMs: 400,
    /** Above anything a person has posted at these settings. */
    scoreFail: 200,
    scoreReview: 130,
    /** Spread of answer times (standard deviation / mean). People are uneven; a metronome is not. */
    minProblemsForSpread: 15,
    spreadFail: 0.12,
    spreadReview: 0.25,
    /** Gaps between key presses inside an answer. */
    minGapsForCadence: 30,
    cadenceFail: 0.08,
    cadenceReview: 0.15,
    machineGapMs: 20,
    machineGapShareFail: 0.3,
    /** Answers that arrived in fewer input events than they have digits (pasted or set by code). */
    missingKeysShareFail: 0.2,
    /** The round may not end sooner than the clock allows (server time), give or take the network. */
    earlySlackMs: 3000,
    overrunSlackMs: 1500,
  };

  const isDay = (d) => typeof d === 'string' && DAY_RE.test(d) && !Number.isNaN(Date.parse(d));
  const isSeed = (s) => Number.isInteger(s) && s >= 0 && s <= MAX_SEED;

  /** A tidy copy of a round key, or null if it isn't one. */
  function cleanKey(key) {
    if (!key || typeof key !== 'object') return null;
    if (key.kind === 'daily') return isDay(key.day) ? { kind: 'daily', day: key.day } : null;
    if (key.kind !== 'classic') return null;
    if (key.set != null) return isDay(key.set) ? { kind: 'classic', set: key.set } : null;
    return isSeed(key.seed) ? { kind: 'classic', seed: key.seed } : null;
  }

  /**
   * The key of a saved round, or null when the round can't go on a verified board: only a
   * finished standard Classic round (120 s, Zetamac's defaults) drawn from a seed or a Daily.
   */
  function roundKey(session) {
    const s = session;
    if (!s || s.mode !== 'classic' || s.aborted || s.duration !== DURATION) return null;
    if (!E.isDefaultConfig({ ...s.config, duration: s.duration })) return null;
    if (s.daily) return cleanKey({ kind: 'daily', day: s.daily });
    if (s.dailySet) return cleanKey({ kind: 'classic', set: s.dailySet });
    return cleanKey({ kind: 'classic', seed: s.seed });
  }

  /**
   * The round's record id: one per player per seed (or per Daily), which is what makes a
   * replay impossible. Dots separate the parts, so a uid with a dot in it is refused.
   */
  function roundId(uid, key) {
    const k = cleanKey(key);
    if (!k || typeof uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) return null;
    if (k.kind === 'daily') return `${uid}.d.${k.day}`;
    return k.set ? `${uid}.c.d${k.set}` : `${uid}.c.${k.seed}`;
  }

  /** The round's problems, in order, exactly as the game draws them. */
  function generator(key) {
    const k = cleanKey(key);
    if (!k) throw new Error('not a round key');
    if (k.kind === 'daily') return E.dailyGenerator(k.day);
    if (k.set) return E.dailyGenerator(k.set);
    return E.createGenerator({ kind: 'classic' }, E.defaultConfig(), E.seededRng(k.seed));
  }

  /**
   * What the app sends for a finished round: for each solved problem, in order, how long it
   * took (ms), the answer as typed, and when each key landed (ms since the problem appeared).
   * @param {{ problems: { op: string, a: number, b: number, ms: number }[] }} session
   * @param {number[][]} keys one list per solved problem
   */
  function logOf(session, keys = []) {
    const problems = (session && session.problems) || [];
    return {
      v: 1,
      ms: problems.map((p) => p.ms),
      ans: problems.map((p) => String(E.answerOf(p))),
      keys: problems.map((_, i) => (Array.isArray(keys[i]) ? keys[i].slice(0, 40) : [])),
    };
  }

  const median = (xs) => {
    const s = xs.slice().sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const mean = (xs) => xs.reduce((t, x) => t + x, 0) / xs.length;
  /** Standard deviation over the mean: 0 for a metronome. */
  const spread = (xs) => {
    const m = mean(xs);
    if (!m) return 0;
    return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))) / m;
  };

  const posInt = (n) => Number.isInteger(n) && n > 0;

  /**
   * Judges a round.
   * @param {object} key the round's key
   * @param {object} log what logOf() made
   * @param {{ elapsedMs?: number }} [opts] elapsedMs: time between the round's start and its
   *   arrival, measured by the verifier's own clock. Left out, the clock checks are skipped.
   * @returns {{ verdict: 'pass'|'review'|'fail', score: number, reasons: string[], stats: object }}
   *   `reasons` are short codes; REASONS has a sentence for each.
   */
  function judge(key, log, opts = {}) {
    const fail = new Set();
    const review = new Set();
    const done = (score = 0, stats = {}) => ({
      verdict: fail.size ? 'fail' : review.size ? 'review' : 'pass',
      score,
      reasons: [...fail, ...review],
      stats,
    });

    const k = cleanKey(key);
    const L = log;
    if (
      !k ||
      !L ||
      L.v !== 1 ||
      !Array.isArray(L.ms) ||
      !Array.isArray(L.ans) ||
      !Array.isArray(L.keys) ||
      L.ms.length !== L.ans.length ||
      L.ms.length !== L.keys.length ||
      L.ms.length > LIMITS.maxProblems
    ) {
      fail.add('malformed');
      return done();
    }
    const n = L.ms.length;
    if (!L.ms.every(posInt) || !L.ans.every((a) => typeof a === 'string' && a.length <= 9)) {
      fail.add('malformed');
      return done();
    }
    for (const ks of L.keys) {
      if (!Array.isArray(ks) || ks.length > 40 || !ks.every((t) => Number.isInteger(t) && t >= 0)) {
        fail.add('malformed');
        return done();
      }
    }

    // Every answer must be the real answer to the problem the seed gives at that place.
    const next = generator(k);
    const digits = [];
    for (let i = 0; i < n; i++) {
      const target = String(E.answerOf(next()));
      if (L.ans[i] !== target) fail.add('wrong-answer');
      digits.push(target.length);
    }
    const score = n;
    if (fail.size) return done(score);

    const total = L.ms.reduce((t, x) => t + x, 0);
    if (total > DURATION * 1000 + LIMITS.overrunSlackMs) fail.add('over-time');
    if (opts.elapsedMs != null) {
      // The clock: a 120-second round can't be handed in before 120 seconds have passed.
      if (opts.elapsedMs < DURATION * 1000 - LIMITS.earlySlackMs) fail.add('too-early');
    }

    if (score > LIMITS.scoreFail) fail.add('score-impossible');
    else if (score >= LIMITS.scoreReview) review.add('score-very-high');

    // Speed: how soon answers of two or more digits arrive.
    const multi = L.ms.filter((_, i) => digits[i] >= 2);
    const quick = multi.filter((t) => t < LIMITS.quickMs).length;
    if (multi.some((t) => t < LIMITS.instantMs)) fail.add('instant-answers');
    else if (multi.length && quick / multi.length > LIMITS.quickShareFail) fail.add('instant-answers');
    else if (quick) review.add('some-very-quick');
    if (n >= 5 && median(L.ms) < LIMITS.medianFailMs) fail.add('too-fast');

    // Evenness: people speed up and slow down from one problem to the next.
    let sp = null;
    if (n >= LIMITS.minProblemsForSpread) {
      sp = spread(L.ms);
      if (sp < LIMITS.spreadFail) fail.add('too-regular');
      else if (sp < LIMITS.spreadReview) review.add('very-regular');
      // Longer answers take longer, if only to type. A script's pace ignores the answer.
      const short = L.ms.filter((_, i) => digits[i] <= 2);
      const long = L.ms.filter((_, i) => digits[i] >= 3);
      if (short.length >= 8 && long.length >= 8 && mean(long) < mean(short) * 1.02) review.add('ignores-difficulty');
    }

    // Keys: each digit needs its own key press, and presses don't land like clockwork.
    let missing = 0;
    const gaps = [];
    for (let i = 0; i < n; i++) {
      const ks = L.keys[i];
      if (ks.length < digits[i]) missing++;
      for (let j = 1; j < ks.length; j++) {
        if (ks[j] < ks[j - 1]) fail.add('malformed');
        gaps.push(ks[j] - ks[j - 1]);
      }
      if (ks.length && ks[ks.length - 1] > L.ms[i] + 50) fail.add('malformed');
    }
    if (n && missing / n > LIMITS.missingKeysShareFail) fail.add('no-key-presses');
    else if (missing) review.add('few-key-presses');
    let cadence = null;
    if (gaps.length >= LIMITS.minGapsForCadence) {
      cadence = spread(gaps);
      const machine = gaps.filter((g) => g < LIMITS.machineGapMs).length / gaps.length;
      if (cadence < LIMITS.cadenceFail || machine > LIMITS.machineGapShareFail) fail.add('machine-typing');
      else if (cadence < LIMITS.cadenceReview) review.add('even-typing');
    }

    return done(score, {
      n,
      totalMs: total,
      medianMs: n ? Math.round(median(L.ms)) : 0,
      spread: sp == null ? null : Math.round(sp * 1000) / 1000,
      cadence: cadence == null ? null : Math.round(cadence * 1000) / 1000,
      quick,
      missingKeys: missing,
    });
  }

  /** A sentence for each reason code, for the review notes and for the player. */
  const REASONS = {
    malformed: 'The round record was not in the expected form.',
    'wrong-answer': 'An answer in the record is not the answer to its problem.',
    'over-time': 'The answers add up to more time than the round has.',
    'too-early': 'The round was handed in before its clock could have run out.',
    'score-impossible': 'The score is beyond what anyone has reached.',
    'score-very-high': 'The score is close to the best ever posted.',
    'instant-answers': 'Answers arrived faster than a person can read and type them.',
    'some-very-quick': 'A few answers were unusually quick.',
    'too-fast': 'The usual time per answer is faster than a person manages.',
    'too-regular': 'Every answer took almost exactly the same time.',
    'very-regular': 'The answers were unusually even in time.',
    'ignores-difficulty': 'Long answers were no slower than short ones.',
    'no-key-presses': 'Answers appeared without the key presses to type them.',
    'few-key-presses': 'Some answers appeared in fewer key presses than they have digits.',
    'machine-typing': 'The key presses were too even or too close together for hands.',
    'even-typing': 'The key presses were unusually even.',
  };

  return { DURATION, LIMITS, REASONS, cleanKey, roundKey, roundId, generator, logOf, judge, isDay };
});
