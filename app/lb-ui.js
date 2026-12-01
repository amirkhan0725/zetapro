// Leaderboard screen: pick a board (Daily, Classic, 80 in 8 or an OA module),
// see the top 50, and join with a nickname to post your own bests after every
// round. Which rounds count and how entries are written live in leaderboard.js;
// this file is the screen and the glue to the signed-in account (S.cloud).
(() => {
  'use strict';

  const Q = window.QS;
  const S = Q.S;
  const LB = window.Leaderboard;
  const E = window.Engine;
  const { esc, report } = Q;
  const $ = (id) => document.getElementById(id);
  const TOP = 50;
  const FRESH_MS = 5 * 60000; // reuse a loaded board for five minutes; Refresh and a post of ours reload it
  const FIRST_DAY = E.DAILY_FIRST_DAY; // Daily #1, from engine.js

  const GROUPS = [
    ['classic', 'Classic'],
    ['daily', 'Daily'],
    ['e80', '80 in 8'],
    ['oa', 'Arcade'],
  ];
  const RULES = {
    daily: 'First try only. Everyone plays the same set.',
    classic: 'Best 120-second round on the standard settings.',
    e80: 'Best net score with −1 marking and no skipping.',
    oa: "Best Test-mode round, Full run stages included. Learn mode doesn't count.",
  };

  // claimed: the account/nickname key known to be ours in the registry this run;
  // taken: the one found held by someone else, which pauses posting until a rename.
  const L = {
    group: 'classic',
    oa: 'bto',
    period: 'week',
    day: null,
    cache: new Map(),
    busy: false,
    renaming: false,
    leaving: false,
    posting: null,
    postAgain: false,
    fake: null,
    claimed: null,
    taken: null,
  };

  const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const dayDate = (day) => {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d, 12);
  };
  const shiftDay = (day, n) => {
    const d = dayDate(day);
    d.setDate(d.getDate() + n);
    return E.dayKey(d);
  };
  const fmtScore = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

  // The account and database; `L.fake` stands in for both in smoke runs.
  let fsBoards = null;
  const remote = () => {
    if (L.fake) return L.fake.remote;
    if (!S.cloud || !S.cloud.db) return null;
    return fsBoards || (fsBoards = LB.firestoreBoards(S.cloud.db));
  };
  const uid = () => (L.fake ? L.fake.uid : S.cloud ? S.cloud.uid() : null);
  // The leaderboard profile, { uid, name, joined }, lives in the synced settings, so a
  // nickname entered once follows the account to every device. It counts only for
  // the account that set it: another account signing in on a shared device must join itself.
  const profile = () => {
    const p = (S.data.settings || {}).lb;
    return p && p.uid && p.uid === uid() ? p : null;
  };
  /** Saves the nickname profile in settings; throws if it wasn't saved, so the flow says so. */
  const SAVE_FAILED = 'save-failed';
  async function saveProfile(p) {
    if (!(await Q.saveSettings({ lb: p })))
      throw Object.assign(new Error('Settings were not saved.'), { code: SAVE_FAILED });
  }
  const joinedName = () => (profile() ? profile().name : null);
  const TAKEN_MSG = 'That nickname is taken. Try another.';
  const PAUSED_MSG = 'That nickname is taken. Pick another to keep posting your scores.';
  const problem = (e) =>
    e && e.code === LB.TAKEN
      ? TAKEN_MSG
      : e && e.code === SAVE_FAILED
        ? "Couldn't save that on this device. Try again."
        : e && e.code === 'permission-denied'
          ? "The leaderboard isn't switched on yet."
          : "Couldn't reach the leaderboard. Check your connection and try again.";
  // A nickname's place in the registry for the account signed in: "uid/key".
  const slot = (name) => `${uid()}/${LB.nameKey(name)}`;
  /** True while the joined nickname is held by someone else: posting waits for a new one. */
  const nameTaken = () => !!joinedName() && L.taken === slot(joinedName());

  function currentBoard() {
    if (L.group === 'daily') return LB.boardId('daily', L.day);
    const kind = L.group === 'oa' ? L.oa : L.group;
    return LB.boardId(kind, L.period === 'all' ? 'all' : `w${LB.weekKey(Date.now())}`);
  }

  // ---- posting ------------------------------------------------------------------

  // What this device has posted (board → score), so a round posts only what changed.
  // A new join (profile.joined) starts it afresh, so joining again posts everything
  // (weekly boards for this week only). It keeps past weeks' boards too, which no
  // longer get posts but still hold entries for rename and leave to reach.
  const bookKey = (id) => `zetapro-lb-${id}`;
  function loadBook(id) {
    const joined = profile() ? profile().joined : null;
    try {
      const b = JSON.parse(localStorage.getItem(bookKey(id)) || 'null');
      if (b && b.joined === joined) return b;
    } catch {
      /* storage blocked or unreadable: start a new book, so nothing counts as posted and the bests go up again */
    }
    return { joined, posted: {} };
  }
  function saveBook(id, book) {
    try {
      localStorage.setItem(bookKey(id), JSON.stringify(book));
    } catch {
      /* storage blocked: the book isn't kept, so the next round starts from an empty one and posts the bests again */
    }
  }

  /**
   * Makes sure the registry has the joined nickname as ours before anything posts
   * under it. A player who joined before the registry existed gets theirs claimed
   * now; if someone else holds it, posting pauses and the rename form opens.
   */
  async function nameReady(r, id, name) {
    const key = slot(name);
    if (L.claimed === key) return true;
    if (L.taken === key) return false;
    let status;
    try {
      status = await LB.ensureClaim(r, id, name);
    } catch (e) {
      console.warn("Leaderboard: couldn't check the nickname; posting waits for the next round:", e);
      return false;
    }
    if (status === 'taken' || status === 'invalid') {
      L.taken = key;
      Q.toast(PAUSED_MSG);
      if (S.view === 'lb' && $('lbMe')) {
        drawMe();
        if ($('lbName')) $('lbName').focus();
      }
      return false;
    }
    // Newly claimed: anything the boards refused before (no claim yet) goes up again.
    if (status === 'claimed') saveBook(id, { ...loadBook(id), posted: {} });
    L.claimed = key;
    return true;
  }

  // ---- verified boards (proof.js) -------------------------------------------------
  // With the round verifier switched on, Classic and Daily scores are posted by it, not
  // by this page: the rounds are handed in, and it writes the entries it has checked.
  const Proof = window.ZetaproProof;
  /** The test postPending uses for boards it must leave to the verifier, or null when it is off. */
  const verifierPosts = () =>
    Proof && Proof.ready() && !L.fake ? (board) => Proof.KINDS.includes(LB.parseBoard(board).kind) : null;
  const VERDICT_MSG = {
    pending: 'That score is being checked before it goes on the leaderboard.',
    rejected: "That round couldn't be verified, so it isn't on the leaderboard. It still counts in your stats.",
  };

  /** Hands in the finished rounds that are waiting; resolves to how many entries went up. */
  async function handInRounds(name, book) {
    if (!verifierPosts()) return 0;
    let up = 0;
    for (const v of await Proof.flush(name)) {
      for (const board of v.posted) {
        book.posted[board] = v.score;
        L.cache.delete(board);
        up++;
      }
      if (VERDICT_MSG[v.verdict]) Q.toast(VERDICT_MSG[v.verdict]);
    }
    return up;
  }

  /**
   * Passes the verifier the boards postPending held back: entries to raise (a first join)
   * and boards to reset (a deleted game). The book then records them as settled, like a
   * board that refused a post, so they are not asked for again on every round.
   */
  async function askVerifier(name, book, held) {
    if (!held || !(held.raise.length + held.reset.length) || !verifierPosts()) return 0;
    const boards = await Proof.sync({
      name,
      raise: held.raise.map((e) => e.board),
      reset: held.reset,
      sessions: S.data.sessions,
    });
    if (!boards) return 0; // not reached: asked again after the next round
    let changed = 0;
    for (const e of held.raise) book.posted[e.board] = e.score;
    for (const board of held.reset) {
      if (boards[board] == null) delete book.posted[board];
      else book.posted[board] = boards[board];
      L.cache.delete(board);
      changed++;
    }
    for (const e of held.raise) if (boards[e.board] != null) L.cache.delete(e.board);
    return changed;
  }

  /** Posts every best this device hasn't posted yet; resolves to how many went up. */
  function catchUp() {
    const id = uid();
    const name = joinedName();
    const r = remote();
    if (!id || !name || !r || L.leaving) return Promise.resolve(0);
    if (L.posting) {
      L.postAgain = true; // a round saved meanwhile goes up once this post is done
      return L.posting;
    }
    L.postAgain = false;
    L.posting = (async () => {
      if (!(await nameReady(r, id, name))) return 0;
      const book = loadBook(id);
      const proofed = await handInRounds(name, book);
      const res = await LB.postPending(r, id, name, S.data.sessions, book.posted, undefined, verifierPosts());
      if (!res) {
        if (proofed) saveBook(id, book);
        return proofed;
      }
      const synced = await askVerifier(name, book, res.held);
      saveBook(id, book);
      if (proofed || synced) res.written += proofed + synced;
      // Only the boards just posted to need reloading; the others stay fresh.
      if (res.written) for (const board of res.settled) L.cache.delete(board);
      for (const board of res.withdrawn || []) L.cache.delete(board); // an entry taken back after a delete
      if (res.error) {
        L.postAgain = false; // offline: wait for the next round rather than retry now
        console.warn('Leaderboard: posting paused until the next round:', res.error);
      }
      return res.written;
    })().finally(() => {
      L.posting = null;
      if (L.postAgain)
        catchUp()
          .then(refreshAfterPost)
          .catch((err) => report(err, 'catchUp'));
    });
    return L.posting;
  }

  /** Waits until no post is going out, whatever the outcome. */
  async function settlePosting() {
    while (L.posting)
      await L.posting.catch(() => {
        /* only waiting for the post to end; a failure of it is reported where catchUp() was called */
      });
  }

  /** Reloads the board on screen if a post just changed it. */
  const refreshAfterPost = (n) => {
    if (n && S.view === 'lb' && !L.cache.has(currentBoard())) fillList(true).catch((err) => report(err, 'fillList'));
  };
  Q.registerSaved(() => {
    catchUp()
      .then(refreshAfterPost)
      .catch((err) => report(err, 'catchUp'));
  });

  // ---- the board ----------------------------------------------------------------

  // Loads still on their way, by board: a redraw while one is out (a sync, the
  // account settling) shares it instead of reading the board again.
  const loading = new Map();

  function loadBoard(board, force) {
    const hit = L.cache.get(board);
    if (hit && !force && Date.now() - hit.t < FRESH_MS) return Promise.resolve(hit);
    if (!force && loading.has(board)) return loading.get(board);
    const p = (async () => {
      const r = remote();
      const id = uid();
      const rows = await r.top(board, TOP);
      // Fewer than TOP rows is the whole board, so a player not among them has no entry to look up.
      const mine =
        id && joinedName() && rows.length >= TOP && !rows.some((e) => e.uid === id) ? await r.mine(board, id) : null;
      const res = { t: Date.now(), rows, mine };
      L.cache.set(board, res);
      return res;
    })().finally(() => {
      if (loading.get(board) === p) loading.delete(board);
    });
    loading.set(board, p);
    return p;
  }

  function listHtml({ rows: all, mine }) {
    const id = uid();
    const rows = all.filter(LB.usable); // a bad entry is skipped, not allowed to break the board
    if (!rows.length)
      return `<p class="lb-empty">No scores yet${L.group === 'daily' && L.day === E.dayKey() ? ' today' : ''}. ${joinedName() ? 'Yours will appear after your next round.' : 'Join to be the first.'}</p>`;
    const row = (e) => `<li class="lb-row${e.uid === id ? ' you' : ''}${e.rank && e.rank <= 3 ? ` top${e.rank}` : ''}">
        <span class="lb-rank">${e.rank || '—'}</span>
        <span class="lb-name">${esc(e.name)}${e.uid === id ? ' <span class="lb-you">you</span>' : ''}</span>
        <span class="lb-score">${fmtScore(e.score)}</span>
        <span class="lb-when">${shortDate.format(e.at)}</span>
      </li>`;
    return `<ol class="lb-rows">${LB.ranked(rows).map(row).join('')}</ol>
      ${mine && LB.usable(mine) ? `<p class="sub lb-sep">Your best, outside the top ${TOP}</p><ol class="lb-rows">${row(mine)}</ol>` : ''}`;
  }

  async function fillList(force = false) {
    const board = currentBoard();
    const box = $('lbList');
    if (!box) return;
    if (!remote()) {
      box.innerHTML = '<p class="lb-empty">Leaderboards need an internet connection.</p>';
      return;
    }
    if (force || !L.cache.has(board)) box.innerHTML = '<p class="lb-empty">Loading…</p>';
    try {
      const res = await loadBoard(board, force);
      if (S.view === 'lb' && currentBoard() === board) box.innerHTML = listHtml(res);
    } catch (e) {
      if (S.view !== 'lb' || currentBoard() !== board) return;
      box.innerHTML = `<p class="lb-empty">${problem(e)}</p>
        <div class="actions"><button class="btn small" data-lb-refresh>Try again</button></div>`;
    }
  }

  // ---- joining ------------------------------------------------------------------

  function meHtml() {
    if (!S.cloud && !L.fake) {
      return `<h2>Join the leaderboard</h2>
        <p class="sub">Joining needs an account, which this copy of the app doesn't have.</p>`;
    }
    if (!uid()) {
      return `<h2>Join the leaderboard</h2>
        <p class="sub" title="Anyone can view the boards; posting needs an account.">Sign in to post your scores.</p>
        <button class="btn primary" data-lb-signin>Sign in</button>`;
    }
    const name = joinedName();
    if (name && nameTaken()) {
      // Joined before nicknames were unique, and someone else holds this one now.
      return `<div class="card-head"><h2>Pick a new nickname</h2><button class="btn link small danger" data-lb-leave>Leave</button></div>
        <p class="sync-msg bad lb-taken" role="alert">${PAUSED_MSG}</p>
        <div class="lb-join"><input id="lbName" maxlength="20" autocomplete="off" spellcheck="false" value="${esc(name)}" placeholder="Nickname" aria-label="Nickname" title="2–20 letters, numbers, spaces, or _ - ."><button class="btn primary" data-lb-join>Save</button></div>
        <p class="sync-msg" id="lbMsg"></p>`;
    }
    if (!name || L.renaming) {
      return `<div class="card-head"><h2>${name ? 'Change nickname' : 'Join the leaderboard'}</h2>${name ? '<button class="btn link small" data-lb-cancel>Cancel</button>' : ''}</div>
        ${
          name
            ? '<p class="sub">Your scores stay; only the name changes.</p>'
            : '<p class="sub" title="Your nickname and best scores are shown to everyone. Your email never is.">Your nickname is public; your email never is. No two players share one.</p>'
        }
        <div class="lb-join"><input id="lbName" maxlength="20" autocomplete="off" spellcheck="false" value="${esc(name || '')}" placeholder="Nickname" aria-label="Nickname" title="2–20 letters, numbers, spaces, or _ - ."><button class="btn primary" data-lb-join>${name ? 'Save' : 'Join'}</button></div>
        <p class="sync-msg" id="lbMsg"></p>`;
    }
    return `<h2>You're on the board</h2>
      <p>As <b>${esc(name)}</b>; your bests post after each round.</p>
      <div class="actions"><button class="btn small" data-lb-rename>Change nickname</button><button class="btn small ghost danger" data-lb-leave>Leave</button></div>`;
  }

  const drawMe = () => {
    $('lbMe').innerHTML = meHtml();
  };

  async function saveName() {
    const msg = $('lbMsg');
    const name = LB.cleanName($('lbName').value);
    if (!name) {
      msg.className = 'sync-msg bad';
      msg.textContent = 'Use 2–20 letters, numbers, spaces, or _ - .';
      return;
    }
    const r = remote();
    const id = uid();
    if (!r || !id || L.busy) return;
    const renaming = !!joinedName();
    const paused = nameTaken();
    if (renaming && name === joinedName() && !paused) {
      // Nothing to change: skip rewriting every board.
      L.renaming = false;
      drawMe();
      return;
    }
    L.busy = true;
    msg.className = 'sync-msg';
    msg.textContent = 'Checking…';
    try {
      // Say so before writing anything if someone else has it (the claim below
      // checks again in a transaction, in case they took it a moment ago).
      if ((await LB.nameStatus(r, id, name)) === 'taken') {
        msg.className = 'sync-msg bad';
        msg.textContent = TAKEN_MSG;
        return;
      }
      msg.textContent = renaming ? 'Saving…' : 'Joining…';
      if (renaming) {
        await settlePosting(); // or a post still going out lands with the old name
        await LB.changeName(r, id, name, S.data.sessions, Object.keys(loadBook(id).posted));
        L.claimed = slot(name);
        await saveProfile({ ...profile(), name });
        L.taken = null;
        // render() below posts whatever waited while the old nickname was taken.
        Q.toast(
          paused
            ? `You're now ${name} on the leaderboard. Your scores post again.`
            : `You're now ${name} on the leaderboard.`,
        );
      } else {
        await LB.claimName(r, id, name); // fails fast if the boards aren't switched on
        L.claimed = slot(name);
        await saveProfile({ uid: id, name, joined: Date.now() });
        const n = await catchUp();
        Q.toast(
          n
            ? `Joined as ${name}: ${n} best score${n === 1 ? '' : 's'} posted.`
            : `Joined as ${name}. Your scores post after each round.`,
        );
      }
      L.renaming = false;
      L.cache.clear();
      render();
    } catch (e) {
      msg.className = 'sync-msg bad';
      msg.textContent = problem(e);
    } finally {
      L.busy = false;
    }
  }

  async function leave() {
    if (L.busy || !confirm('Leave the leaderboard? Your scores are removed from every board.')) return;
    const id = uid();
    L.busy = true;
    L.leaving = true; // no new posts from here on
    try {
      // A post still going out could land after the deletes and leave an entry behind.
      await settlePosting();
      // The posting book also lists boards whose rounds were deleted since.
      await LB.leave(remote(), id, S.data.sessions, Object.keys(loadBook(id).posted));
      await saveProfile(null);
      L.claimed = null;
      L.taken = null;
      try {
        localStorage.removeItem(bookKey(id));
      } catch {
        /* storage blocked: a stale book stays, and loadBook ignores one from before this join */
      }
      L.cache.clear();
      Q.toast('You left the leaderboard. Your scores were removed.');
      render();
    } catch (e) {
      Q.toast(problem(e));
    } finally {
      L.busy = false;
      L.leaving = false;
    }
  }

  // ---- the screen ---------------------------------------------------------------

  function render() {
    if (!L.day || L.day > E.dayKey()) L.day = E.dayKey();
    const today = E.dayKey();
    const kind = L.group === 'oa' ? L.oa : L.group;
    const title =
      L.group === 'daily'
        ? `Daily #${E.dailyNumber(L.day)} · ${longDate.format(dayDate(L.day))}`
        : `${LB.kindById[kind].name} · ${L.period === 'all' ? 'All time' : 'This week'}`;
    const picker =
      L.group === 'daily'
        ? `<div class="lb-day">
          <button class="btn small" data-lb-day="-1" aria-label="Previous day"${L.day <= FIRST_DAY ? ' disabled' : ''}>‹</button>
          <span>${L.day === today ? 'Today' : longDate.format(dayDate(L.day))}</span>
          <button class="btn small" data-lb-day="1" aria-label="Next day"${L.day >= today ? ' disabled' : ''}>›</button>
        </div>`
        : `<div class="seg" role="group" aria-label="Period">${[
            ['week', 'This week'],
            ['all', 'All time'],
          ]
            .map(
              ([p, l]) =>
                `<button data-lb-period="${p}" class="${L.period === p ? 'on' : ''}" aria-pressed="${L.period === p}">${l}</button>`,
            )
            .join('')}</div>`;
    $('view-lb').innerHTML = `
      <div class="page-head">
        <div class="stats-title"><h1>Leaderboard</h1>
          <div class="seg" role="group" aria-label="Which board">${GROUPS.map(
            ([g, l]) =>
              `<button data-lb-group="${g}" class="${L.group === g ? 'on' : ''}" aria-pressed="${L.group === g}">${l}</button>`,
          ).join('')}</div>
        </div>
        <div class="filters">${picker}</div>
      </div>
      ${
        L.group === 'oa'
          ? `<div class="chips lb-kinds">${LB.KINDS.filter((k) => k.group === 'oa')
              .map(
                (k) =>
                  `<button class="chip${L.oa === k.id ? ' on' : ''}" data-lb-kind="${k.id}" aria-pressed="${L.oa === k.id}">${k.name}</button>`,
              )
              .join('')}</div>`
          : ''
      }
      <div class="lb-cols">
        <div class="card lb-board">
          <div class="card-head"><h2>${esc(title)}</h2><button class="btn link small" data-lb-refresh>Refresh</button></div>
          <p class="sub lb-rule">${RULES[L.group]}</p>
          <div id="lbList"></div>
        </div>
        <div class="card lb-me" id="lbMe">${meHtml()}</div>
      </div>
      <p class="sub lb-fine" title="Scores are checked for realistic ranges but not replayed, so treat the boards as friendly competition.">Scores are range-checked, not replayed.</p>`;
    fillList().catch((err) => report(err, 'fillList'));
    catchUp()
      .then(refreshAfterPost)
      .catch((err) => report(err, 'catchUp'));
  }

  $('view-lb').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.lbGroup) L.group = d.lbGroup;
    else if (d.lbPeriod) L.period = d.lbPeriod;
    else if (d.lbKind) L.oa = d.lbKind;
    else if (d.lbDay) L.day = shiftDay(L.day, Number(d.lbDay));
    else if ('lbRefresh' in d) return fillList(true);
    else if ('lbSignin' in d) return Q.openAccount();
    else if ('lbJoin' in d) return saveName();
    else if ('lbRename' in d || 'lbCancel' in d) {
      L.renaming = 'lbRename' in d;
      drawMe();
      if (L.renaming) $('lbName').focus();
      return;
    } else if ('lbLeave' in d) return leave();
    else return;
    // The redraw replaces the button, so keyboard focus moves to its new copy.
    const key = Object.keys(d).find((k) => /^lb[A-Z]/.test(k));
    const again =
      document.activeElement === b ? `[data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${d[key]}"]` : null;
    render();
    const nb = again && $('view-lb').querySelector(again);
    if (nb && !nb.disabled) nb.focus();
  });
  $('view-lb').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'lbName') saveName().catch((err) => report(err, 'saveName'));
  });

  // As you type a nickname, say right away if someone else has it.
  let checkTimer = 0;
  $('view-lb').addEventListener('input', (e) => {
    if (e.target.id !== 'lbName') return;
    clearTimeout(checkTimer);
    const msg = $('lbMsg');
    if (msg && msg.textContent === TAKEN_MSG) {
      msg.className = 'sync-msg';
      msg.textContent = '';
    }
    checkTimer = setTimeout(async () => {
      const r = remote();
      const typed = e.target.value;
      if (!r || !uid() || !LB.nameKey(typed)) return;
      let status;
      try {
        status = await LB.nameStatus(r, uid(), typed);
      } catch {
        return;
      } // offline: Save says so
      const box = $('lbName');
      const out = $('lbMsg');
      if (status !== 'taken' || !box || box.value !== typed || !out || L.busy) return;
      out.className = 'sync-msg bad';
      out.textContent = TAKEN_MSG;
    }, 300);
  });

  Q.registerView('lb', render);

  // Exposed for capture/automation runs only.
  window.__lb = {
    L,
    name: joinedName,
    render,
    catchUp,
    fake: (f) => {
      L.fake = f;
      L.claimed = null;
      L.taken = null;
      L.cache.clear();
      loading.clear();
    },
  };
})();
