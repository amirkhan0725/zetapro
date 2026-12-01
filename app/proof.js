// The app's side of round verification. A Classic or Daily round by a signed-in player is
// announced to the verifier when it starts and handed in when it ends; the verifier
// (worker/, at VERIFY_URL) replays it and, if it was played at human speed, puts the score
// on the leaderboard itself. renderer/verify.js holds the rules both sides share.
//
// Nothing here ever holds up play. The start call runs in the background; if it fails
// (offline, signed out, verifier down) the round is simply played unverified and does not
// post. A finished round waits in a small queue on this device until it has been handed
// in, so a lost connection at the last second costs nothing.
//
// With VERIFY_URL set to '' this file does nothing and the leaderboard posts the old way
// (lb-ui.js): that is the off switch. See worker/README.md.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.ZetaproProof = factory({ window: root });
})(typeof self !== 'undefined' ? self : this, function (deps) {
  'use strict';

  // `deps` is the page (window) in the app; a test passes its own address, network and storage.
  const { window, url, fetchImpl, storage } = deps;
  const now = deps.now || (() => Date.now());

  /** The verifier's address, or '' while verification is off. */
  const VERIFY_URL = 'https://verify.zetapro.app';
  const base = (url === undefined ? VERIFY_URL : url).replace(/\/+$/, '');

  const V = window.ZetaproVerify;
  const QUEUE_KEY = 'zetapro-proofs';
  const QUEUE_MAX = 20;
  const DAY = 864e5;
  const doFetch = fetchImpl || ((...a) => window.fetch(...a));
  const store = () => {
    if (storage !== undefined) return storage;
    try {
      return window.localStorage;
    } catch {
      return null; // storage blocked: hand-ins are only tried once, while the page is open
    }
  };

  const cloud = () => (window.QS && window.QS.S ? window.QS.S.cloud : null);
  const on = () => !!base;
  /** Whether a round started now could be verified: switched on, and a player is signed in. */
  const ready = () => on() && !!cloud() && cloud().signedIn() && typeof cloud().idToken === 'function';

  /** Calls the verifier as the signed-in player. Resolves { status, body }; rejects when it can't be reached. */
  async function call(route, body) {
    const idToken = await cloud().idToken();
    if (!idToken) throw new Error('not signed in');
    const res = await doFetch(`${base}${route}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${idToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* not JSON: treated as a failure by the status */
    }
    return { status: res.status, body: data || {} };
  }

  // ---- the queue of finished rounds still to hand in ----------------------------------------
  let memory = []; // used when storage is blocked
  function readQueue() {
    const s = store();
    if (!s) return memory;
    try {
      const q = JSON.parse(s.getItem(QUEUE_KEY) || '[]');
      return Array.isArray(q) ? q.filter((p) => p && p.token && p.log && now() - p.at < DAY) : [];
    } catch {
      return [];
    }
  }
  function writeQueue(q) {
    memory = q;
    const s = store();
    if (!s) return;
    try {
      if (q.length) s.setItem(QUEUE_KEY, JSON.stringify(q));
      else s.removeItem(QUEUE_KEY);
    } catch {
      /* storage full or blocked: the hand-ins stay in memory for this visit */
    }
  }

  /**
   * A round is starting. Tells the verifier in the background and returns the round's
   * proof, or null when this round can't be verified (not a standard round, or not ready).
   * @param {object} round what verify.js's roundKey reads: mode, duration, config, seed / daily / dailySet
   */
  function start(round) {
    if (!ready() || !V) return null;
    const key = V.roundKey({ ...round, aborted: false });
    if (!key) return null;
    const proof = { key, uid: cloud().uid(), token: null };
    call('/start', { key })
      .then((r) => {
        if (r.status === 200 && r.body.token) proof.token = r.body.token;
      })
      .catch(() => {
        /* offline or the verifier is down: the round is played unverified */
      });
    return proof;
  }

  /**
   * A round has finished. Queues its hand-in if the verifier answered the start call;
   * the leaderboard code sends the queue (flush). Returns whether it was queued.
   * @param {object} proof from start()
   * @param {object} session the saved round
   * @param {number[][]} keys when each key landed, per solved problem
   * @param {string} week the Monday of the round's week (the weekly board it belongs to)
   */
  function finish(proof, session, keys, week) {
    if (proof && !proof.token) missed++;
    if (!proof || !proof.token || !V) return false;
    const key = V.roundKey(session);
    if (!key || V.roundId(proof.uid, key) !== V.roundId(proof.uid, proof.key)) return false;
    const q = readQueue();
    q.push({ uid: proof.uid, token: proof.token, week, at: now(), log: V.logOf(session, keys) });
    writeQueue(q.slice(-QUEUE_MAX));
    return true;
  }

  /**
   * Hands in every queued round of the signed-in player. Resolves the verdicts,
   * [{ verdict: 'ok'|'pending'|'rejected'|'already', score, posted, reasons }]. A round the
   * verifier could not be reached for stays queued.
   */
  async function flush(name) {
    if (!ready()) return [];
    const uid = cloud().uid();
    const out = [];
    const keep = [];
    for (const p of readQueue()) {
      if (p.uid !== uid) {
        keep.push(p); // another account's round: it waits for that account
        continue;
      }
      let r;
      try {
        r = await call('/submit', { token: p.token, name, week: p.week, log: p.log });
      } catch {
        keep.push(p);
        continue;
      }
      if (r.status === 200) out.push({ posted: [], reasons: [], ...r.body });
      else if (r.status === 409) out.push({ verdict: 'already', score: null, posted: [], reasons: [] });
      else if (r.status === 401 || r.status >= 500)
        keep.push(p); // signed out for a moment, or a server fault
      else if (r.body.error === 'name-not-yours' || r.body.error === 'bad-name')
        keep.push(p); // the nickname isn't settled yet
      else out.push({ verdict: 'rejected', score: null, posted: [], reasons: [r.body.error || 'refused'] });
    }
    writeQueue(keep);
    return out;
  }

  /**
   * Asks the verifier to set this player's entries from their verified rounds: `raise`
   * boards may only go up (joining), `reset` boards are set exactly (a game was deleted).
   * `sessions` are the saved rounds; only the verifiable ones are named to the verifier.
   * Resolves { board: score | null }, or null when the verifier could not be reached.
   */
  async function sync({ name, raise = [], reset = [], sessions = [] }) {
    if (!ready() || !V || !(raise.length + reset.length)) return {};
    const uid = cloud().uid();
    const have = [];
    for (const s of sessions) {
      const id = V.roundId(uid, V.roundKey(s));
      if (id) have.push(id);
    }
    const out = {};
    const all = [...raise.map((b) => [b, 'raise']), ...reset.map((b) => [b, 'reset'])];
    try {
      for (let i = 0; i < all.length; i += 12) {
        const part = all.slice(i, i + 12);
        const r = await call('/sync', {
          name,
          raise: part.filter((x) => x[1] === 'raise').map((x) => x[0]),
          reset: part.filter((x) => x[1] === 'reset').map((x) => x[0]),
          have: have.slice(-400),
        });
        if (r.status !== 200) return null;
        Object.assign(out, r.body.boards || {});
      }
    } catch {
      return null;
    }
    return out;
  }

  // Rounds this visit that finished without the verifier having answered their start call.
  // The app tells the player each time; this count is for looking into reports.
  let missed = 0;

  /** The board kinds only the verifier may post to, once verification is on. */
  const KINDS = ['classic', 'daily'];

  return {
    VERIFY_URL: base,
    KINDS,
    on,
    ready,
    start,
    finish,
    flush,
    sync,
    queued: () => readQueue().length,
    missed: () => missed,
  };
});
