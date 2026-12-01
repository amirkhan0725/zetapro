// Leaderboards: a signed-in player who joins with a nickname posts their best
// scores to shared boards in Firestore that anyone can read. The Firestore rules
// (firestore.rules) check each entry: own entry only, a realistic score, never
// lowered, and a daily never changed. Rounds aren't replayed on a server, so a
// determined cheater could still post a fake score: the boards are for fun.
//
// Layout: boards/{board}/entries/{uid} = { name, score, at }
//   board = '<kind>.<period>'. period is 'all', 'w<Monday as YYYY-MM-DD>' for the
//   week, or for the Daily Challenge the day itself (one first try per player).
// names/{key} = { uid, name }: the nickname registry, so no two players share a
//   nickname. key is the nickname in lowercase (see nameKey). The rules let only
//   the key's owner post entries under that nickname, and nobody take a held key.
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./engine.js'), require('./e80.js'), require('./weeks.js'));
  else root.Leaderboard = factory(root.Engine, root.E80, root.ZetaproWeeks);
})(typeof self !== 'undefined' ? self : this, function (E, X, W) {
  'use strict';

  const OA_ONLY = (module, game) => (s) =>
    s.mode === 'oa' && s.module === module && (s.game || null) === game && !s.practice && !s.aborted ? s.score : null;

  /**
   * Every board kind, with the score range the rules accept and how a saved round scores
   * on it, or null. firestore.rules gets its ranges and its list of dailies from here:
   * after changing a kind run `npm run rules` (tools/build-rules.mjs); a test fails until you do.
   */
  const KINDS = [
    {
      id: 'daily',
      name: 'Daily Challenge',
      group: 'daily',
      daily: true, // one entry per player per day; tools/build-rules.mjs reads this
      range: [0, 250],
      of: (s) => (s.daily && s.mode === 'classic' ? s.score : null),
    },
    {
      id: 'classic',
      name: 'Classic',
      group: 'classic',
      range: [0, 250],
      of: (s) => (s.mode === 'classic' && !s.aborted && E.isDefaultConfig(s.config) ? s.score : null),
    },
    {
      id: 'e80',
      name: '80 in 8',
      group: 'e80',
      range: [-80, 80],
      of: (s) => (X.isAttempt(s) && s.settings && s.settings.penalty === 1 && !s.settings.allowSkip ? s.score : null),
    },
    { id: 'bto', name: 'Beat the Odds', group: 'oa', range: [-30, 30], of: OA_ONLY('bto', null) },
    { id: 'nl', name: 'NumberLogic', group: 'oa', range: [-26, 26], of: OA_ONLY('nl', null) },
    { id: 'll', name: 'Likelihood-list', group: 'oa', range: [0, 15], of: OA_ONLY('ll', null) },
    { id: 'iv', name: 'Intervals', group: 'oa', range: [0, 18], of: OA_ONLY('iv', null) },
    { id: 'ob', name: 'Orderbooks', group: 'oa', range: [0, 20], of: OA_ONLY('ob', null) },
    { id: 'numberbox', name: 'Number Box', group: 'oa', range: [-200, 90], of: OA_ONLY('zap', 'numberbox') },
    { id: 'codes', name: 'Code Compare', group: 'oa', range: [-60, 60], of: OA_ONLY('zap', 'codes') },
    // 'balloon2': Balloon since its balloons got colors (1.11.2). Games from before scored on a
    // much higher scale, so they stay off this board; the old 'balloon' boards are no longer shown.
    // The most a game can score: 5 balloons a color, each cashed one pump short of its limit.
    {
      id: 'balloon2',
      name: 'Balloon',
      group: 'oa',
      range: [0, 1325],
      of: (s) => (s.balloonLimits ? OA_ONLY('zap', 'balloon')(s) : null),
    },
  ];
  const kindById = Object.fromEntries(KINDS.map((k) => [k.id, k]));

  /** The Monday that starts `at`'s local week, as 'YYYY-MM-DD'. */
  const weekKey = W.mondayKey;

  const boardId = (kind, period) => `${kind}.${period}`;
  const parseBoard = (board) => {
    const [kind, period] = board.split('.');
    return { kind, period };
  };

  const inRange = (kind, score) =>
    Number.isFinite(score) && score >= kindById[kind].range[0] && score <= kindById[kind].range[1];

  // A saved round never changes, so its entries are worked out once per round object:
  // bests() runs after every round and on every leaderboard redraw, over every round.
  const entryCache = new WeakMap();

  /**
   * The boards one round reaches: [{ board, score, at }] (shared between calls: read
   * only). Its week's board gets a post only while that week is on (see pending).
   */
  function entriesOf(s) {
    const hit = entryCache.get(s);
    if (hit) return hit;
    const out = [];
    let week = null;
    for (const k of KINDS) {
      const score = k.of(s);
      if (score == null || !inRange(k.id, score)) continue;
      if (k.id === 'daily') out.push({ board: boardId('daily', s.daily), score, at: s.at });
      else {
        week = week || `w${weekKey(s.at)}`;
        out.push({ board: boardId(k.id, 'all'), score, at: s.at });
        out.push({ board: boardId(k.id, week), score, at: s.at });
      }
    }
    entryCache.set(s, out);
    return out;
  }

  /**
   * A player's entry on every board their rounds reach: the best score (earliest
   * on a tie), except a daily, where the first try stands. Past weeks included, so
   * rename and leave still reach entries posted to them.
   */
  function bests(sessions) {
    const out = new Map();
    for (const s of sessions.slice().sort((a, b) => a.at - b.at)) {
      for (const e of entriesOf(s)) {
        const cur = out.get(e.board);
        if (!cur || (!e.board.startsWith('daily.') && e.score > cur.score))
          out.set(e.board, { score: e.score, at: e.at });
      }
    }
    return out;
  }

  /**
   * The entries still to post: every best that differs from what this device last
   * posted (`posted`: board → score). Catches up after offline rounds and new joins.
   * Weekly boards only for the week of `now`: the app shows no other week, so a
   * first join with a long history skips a write per kind for every week before.
   * Entries already on a past week's board stay where they are.
   */
  function pending(sessions, posted = {}, now = Date.now()) {
    const week = `w${weekKey(now)}`;
    const out = [];
    for (const [board, e] of bests(sessions)) {
      const { period } = parseBoard(board);
      if (period[0] === 'w' && period !== week) continue; // a past week
      if (posted[board] !== e.score) out.push({ board, ...e });
    }
    return out;
  }

  /**
   * A tidy nickname, or null: 2–20 letters, digits, spaces, '_', '-' or '.', with
   * spaces collapsed and trimmed, at least one letter or digit, and not '__…__'
   * (Firestore keeps those document ids for itself).
   */
  function cleanName(raw) {
    const name = String(raw || '')
      .replace(/\s+/g, ' ')
      .trim();
    return /^[A-Za-z0-9 _.-]{2,20}$/.test(name) && /[A-Za-z0-9]/.test(name) && !/^__.*__$/.test(name) ? name : null;
  }

  /** The registry key of a nickname: the tidy name in lowercase, or null. "Amir  K" and "amir k" share one. */
  function nameKey(raw) {
    const name = cleanName(raw);
    return name ? name.toLowerCase() : null;
  }

  /** Competition ranking (1, 2, 2, 4) over entries sorted best first, earlier first on a tie. */
  /** No round predates the app, so an entry time before this is bad data (firestore.rules agrees). */
  const EARLIEST_AT = Date.UTC(2026, 0, 1);

  /**
   * An entry that can be shown: its time is a whole number of ms from EARLIEST_AT up
   * to the latest date a Date can hold. The date formatter throws on anything else,
   * which would take the whole board down with it.
   */
  const usable = (e) => !!e && Number.isInteger(e.at) && e.at >= EARLIEST_AT && e.at <= 8.64e15;

  function ranked(entries) {
    const list = entries.slice().sort((a, b) => b.score - a.score || a.at - b.at);
    let rank = 0;
    return list.map((e, i) => {
      if (!i || list[i - 1].score !== e.score) rank = i + 1;
      return { ...e, rank };
    });
  }

  // Writes go out this many at a time. One after another, a first join, rename or leave
  // waited a round trip per board, and a long-time player reaches hundreds of boards.
  const BATCH = 20;

  /**
   * Runs `fn` on every item, BATCH at a time, and gives each outcome as
   * Promise.allSettled does. Stops after a batch with an outcome `fatal` accepts.
   */
  async function inBatches(items, fn, fatal) {
    const out = [];
    for (let i = 0; i < items.length; i += BATCH) {
      const res = await Promise.allSettled(items.slice(i, i + BATCH).map(fn));
      out.push(...res);
      if (res.some((r) => r.status === 'rejected' && fatal(r.reason))) break;
    }
    return out;
  }

  const isCode = (code) => (err) => !!err && err.code === code;

  /**
   * Writes entries to the boards, stopping at the first network error (returned as
   * `error`, to retry later). Returns how many were written and which boards are
   * settled: written, or refused because the board already holds a better score or
   * that daily, which is expected rather than an error.
   */
  async function post(remote, uid, name, entries) {
    const refused = isCode('permission-denied');
    const res = await inBatches(
      entries,
      (e) => remote.put(e.board, uid, { name, score: e.score, at: e.at }),
      (err) => !refused(err),
    );
    const settled = [];
    let written = 0;
    let error = null;
    res.forEach((r, i) => {
      if (r.status === 'fulfilled') written++;
      else if (!refused(r.reason)) {
        error = error || r.reason;
        return;
      }
      settled.push(entries[i].board);
    });
    return { written, settled, error };
  }

  /**
   * Posts the bests in `sessions` that `posted` (this device's book: board → score)
   * doesn't list yet, and records in `posted` each board that settled. Resolves to
   * post()'s result plus `withdrawn` (boards whose entry was taken back because its round
   * was deleted), or null when there was nothing to do.
   *
   * `held(board)` names boards only the round verifier may write (proof.js). Nothing is
   * written to or removed from those here; what they would have got is returned as
   * `held: { raise: [entries], reset: [boards] }` for the caller to pass to the verifier.
   */
  async function postPending(remote, uid, name, sessions, posted, now, held = null) {
    const isHeld = (board) => !!held && held(board);
    const allGone = withdrawals(sessions, posted, now);
    const heldBack = { raise: [], reset: allGone.filter(isHeld) };
    // First take back what deleted rounds left behind: the rules never lower a score, so
    // a lower best can only go up once the old entry is gone.
    const gone = allGone.filter((b) => !isHeld(b));
    const taken = await inBatches(
      gone,
      (board) => remote.remove(board, uid),
      () => true,
    );
    const failed = taken.find((r) => r.status === 'rejected');
    taken.forEach((r, i) => {
      if (r.status === 'fulfilled') delete posted[gone[i]];
    });
    const withdrawn = gone.filter((_, i) => taken[i].status === 'fulfilled');
    if (failed) return { written: 0, settled: [], withdrawn, error: failed.reason, held: heldBack };
    const all = pending(sessions, posted, now);
    // A board being reset is set by the verifier in one go, so it needs no raise as well.
    heldBack.raise = all.filter((e) => isHeld(e.board) && !heldBack.reset.includes(e.board));
    const todo = all.filter((e) => !isHeld(e.board));
    const anyHeld = heldBack.raise.length + heldBack.reset.length > 0;
    if (!todo.length)
      return gone.length || anyHeld ? { written: 0, settled: [], withdrawn, error: null, held: heldBack } : null;
    const res = { ...(await post(remote, uid, name, todo)), withdrawn, held: heldBack };
    const scores = new Map(todo.map((e) => [e.board, e.score]));
    for (const board of res.settled) posted[board] = scores.get(board);
    return res;
  }

  /**
   * Boards where this device posted a score its rounds no longer reach, because the round
   * was deleted: the best is now lower, or there is none. Only this week's and the all-time
   * boards (the ones shown), and never a daily, where the first try stands even if deleted
   * (otherwise deleting would buy a second try). Only what this device's book lists, so a
   * device that simply hasn't synced a better round from elsewhere never removes it.
   */
  function withdrawals(sessions, posted = {}, now = Date.now()) {
    const week = `w${weekKey(now)}`;
    const best = bests(sessions);
    return Object.keys(posted).filter((board) => {
      const { kind, period } = parseBoard(board);
      if (!kindById[kind] || kindById[kind].daily) return false;
      if (period !== 'all' && period !== week) return false;
      const cur = best.get(board);
      return !cur || cur.score < posted[board];
    });
  }

  /**
   * Every board the player's rounds reach, past weeks included, plus `extra` (the
   * boards this device posted to, e.g. for rounds deleted since).
   */
  const boardsOf = (sessions, extra = []) => [...new Set([...bests(sessions).keys(), ...extra])];

  /** A new nickname on every board the player's rounds reach (scores untouched). */
  async function rename(remote, uid, name, sessions, extra = []) {
    const missing = isCode('not-found'); // a board never posted to
    const res = await inBatches(
      boardsOf(sessions, extra),
      (board) => remote.rename(board, uid, name),
      (err) => !missing(err),
    );
    const bad = res.find((r) => r.status === 'rejected' && !missing(r.reason));
    if (bad) throw bad.reason;
    return res.filter((r) => r.status === 'fulfilled').length;
  }

  // ---- the nickname registry ------------------------------------------------------

  const TAKEN = 'name-taken';
  const nameTaken = () => Object.assign(new Error('That nickname is taken.'), { code: TAKEN });

  /** For the form's check as you type: 'free', 'mine', 'taken' or 'invalid'. */
  async function nameStatus(remote, uid, raw) {
    const key = nameKey(raw);
    if (!key) return 'invalid';
    const owner = await remote.nameOwner(key);
    return !owner ? 'free' : owner.uid === uid ? 'mine' : 'taken';
  }

  /**
   * Claims a nickname's key for `uid` (a transaction: it never takes a held key).
   * Resolves true when newly claimed, false when it was already theirs; rejects
   * with code 'name-taken' when someone else holds it.
   */
  async function claimName(remote, uid, raw) {
    const name = cleanName(raw);
    if (!name) throw Object.assign(new Error('Not a usable nickname.'), { code: 'invalid-argument' });
    return remote.claim(name.toLowerCase(), uid, name);
  }

  /** Gives up every key `uid` holds but `keep`; resolves to how many. */
  async function releaseNames(remote, uid, keep = null) {
    const keys = (await remote.namesOf(uid)).filter((k) => k !== keep);
    for (const key of keys) await remote.release(key, uid);
    return keys.length;
  }

  /**
   * Before posting under a nickname, maybe one joined before the registry existed:
   * 'mine' (already held), 'claimed' (was free, now held), or 'taken' / 'invalid',
   * when posting must wait for a new nickname. Network errors reject.
   */
  async function ensureClaim(remote, uid, raw) {
    if (!nameKey(raw)) return 'invalid';
    try {
      return (await claimName(remote, uid, raw)) ? 'claimed' : 'mine';
    } catch (e) {
      if (e && e.code === TAKEN) return 'taken';
      throw e;
    }
  }

  /**
   * A new nickname: claim its key first (rejects 'name-taken'), then rename every
   * entry, then give up the old key. In that order every name on a board stays held
   * by its poster, even if the run stops halfway. A new case of your own nickname
   * is the same key, so that only renames the entries.
   */
  async function changeName(remote, uid, raw, sessions, extra = []) {
    const name = cleanName(raw);
    await claimName(remote, uid, name);
    const n = await rename(remote, uid, name, sessions, extra);
    await releaseNames(remote, uid, name.toLowerCase());
    return n;
  }

  /**
   * Leaving: remove the player's entry from every board their rounds reach, and
   * from `extra`, then give up their nickname so someone else can have it.
   */
  async function leave(remote, uid, sessions, extra = []) {
    const boards = boardsOf(sessions, extra);
    const bad = (
      await inBatches(
        boards,
        (board) => remote.remove(board, uid),
        () => true,
      )
    ).find((r) => r.status === 'rejected');
    if (bad) throw bad.reason;
    await releaseNames(remote, uid);
    return boards.length;
  }

  /** The Firestore side, through the compat SDK the app already loads. */
  function firestoreBoards(db) {
    const entries = (board) => db.collection('boards').doc(board).collection('entries');
    const names = db.collection('names');
    return {
      async top(board, n) {
        const snap = await entries(board).orderBy('score', 'desc').limit(n).get();
        const out = [];
        snap.forEach((doc) => out.push({ uid: doc.id, ...doc.data() }));
        return out;
      },
      async mine(board, uid) {
        const doc = await entries(board).doc(uid).get();
        return doc.exists ? { uid, ...doc.data() } : null;
      },
      put: (board, uid, entry) => entries(board).doc(uid).set(entry),
      rename: (board, uid, name) => entries(board).doc(uid).update({ name }),
      remove: (board, uid) => entries(board).doc(uid).delete(),
      async nameOwner(key) {
        const doc = await names.doc(key).get();
        return doc.exists ? doc.data() : null;
      },
      claim: (key, uid, name) =>
        db.runTransaction(async (t) => {
          const ref = names.doc(key);
          const doc = await t.get(ref);
          if (doc.exists) {
            if (doc.data().uid === uid) return false;
            throw nameTaken();
          }
          t.set(ref, { uid, name });
          return true;
        }),
      async namesOf(uid) {
        const snap = await names.where('uid', '==', uid).get();
        const out = [];
        snap.forEach((doc) => out.push(doc.id));
        return out;
      },
      // Read first: the rules refuse deleting a key that's gone or someone else's.
      release: (key, uid) =>
        db.runTransaction(async (t) => {
          const ref = names.doc(key);
          const doc = await t.get(ref);
          if (doc.exists && doc.data().uid === uid) t.delete(ref);
        }),
    };
  }

  return {
    KINDS,
    kindById,
    BATCH,
    TAKEN,
    EARLIEST_AT,
    usable,
    weekKey,
    boardId,
    parseBoard,
    entriesOf,
    bests,
    pending,
    withdrawals,
    cleanName,
    nameKey,
    nameTaken,
    ranked,
    post,
    postPending,
    rename,
    leave,
    nameStatus,
    claimName,
    releaseNames,
    ensureClaim,
    changeName,
    firestoreBoards,
  };
});
