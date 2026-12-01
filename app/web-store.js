// window.zm, the page's storage API. On desktop it wraps the preload's bridge
// (window.zmDesktop), which passes the whole data file as JSON text to parse
// here: much faster than Electron copying it as objects. In a browser it is
// the same API backed by IndexedDB, using the same DataModel rules.
//
// In a browser several pages share one saved record: two tabs of the app, or the
// installed app and a tab. So a change is never "write my copy": each one reads the stored
// record, applies the change to it and writes it back inside one transaction,
// which the browser runs one at a time. Other pages are then told over a
// BroadcastChannel, so they reread before their next use and can redraw.
(function () {
  'use strict';
  if (window.zm) return;

  const desktop = window.zmDesktop;
  if (desktop) {
    const parse = (text) => JSON.parse(text);
    window.zm = {
      ...desktop, // platform and the calls that pass little data, as they are
      load: async () => parse(await desktop.load()),
      deleteSessions: async (keys) => parse(await desktop.deleteSessions(keys)),
      restoreSessions: async (sessions) => parse(await desktop.restoreSessions(JSON.stringify(sessions))),
      clearDevice: async () => parse(await desktop.clearDevice()),
      mergeRemote: async (remote) =>
        parse(await desktop.mergeRemote(JSON.stringify(remote === undefined ? null : remote))),
      // One window owns the file on desktop, so nothing else changes it.
      onExternalChange: () => () => {},
    };
    return;
  }

  const DM = window.DataModel;
  const DB_NAME = 'zetapro';
  const STORE = 'kv';
  const SYNC_KEY = 'zetapro-sync';
  const CHANNEL = 'zetapro-store';

  let dbp = null;
  let conn = null;
  const forget = (d) => {
    if (conn !== d) return;
    conn = null;
    dbp = null;
  };
  function db() {
    if (!dbp) {
      const p = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => {
          const d = req.result;
          // The browser can drop the connection (site data cleared, or iOS after
          // the app sat in the background); the next call then opens a new one.
          d.onclose = () => forget(d);
          d.onversionchange = () => {
            d.close();
            forget(d);
          };
          conn = d;
          resolve(d);
        };
        req.onerror = () => reject(req.error);
      });
      dbp = p;
      p.catch(() => {
        if (dbp === p) dbp = null;
      }); // a failed open is tried again next time
    }
    return dbp;
  }

  // What a closed or lost connection looks like: "The database connection is
  // closing" (Chrome), "Connection to Indexed Database server lost" (Safari).
  const lostConnection = (e) => !!e && (e.name === 'InvalidStateError' || e.name === 'UnknownError');

  async function idb(mode, fn, retried = false) {
    const d = await db();
    try {
      return await new Promise((resolve, reject) => {
        const tx = d.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req && req.result);
        tx.onerror = () => reject(tx.error);
        // Running out of space aborts a transaction with no error event; without
        // this the save would never finish.
        tx.onabort = () => reject(tx.error || new Error('Saving was interrupted.'));
      });
    } catch (e) {
      if (retried || !lostConnection(e)) throw e;
      // Every call reads or writes the whole record, so one retry on a fresh
      // connection is safe.
      try {
        d.close();
      } catch {
        /* already closed */
      }
      forget(d);
      return idb(mode, fn, true);
    }
  }

  /**
   * Reads the record, lets `compute` decide the next one, and writes it, all in one
   * transaction, so no other page's write can land in between. `compute(stored)` returns
   * { value, write }; it can run twice (a lost connection is retried), so it must not
   * change anything outside what it returns.
   */
  async function readModifyWrite(key, compute, retried = false) {
    const d = await db();
    try {
      return await new Promise((resolve, reject) => {
        const tx = d.transaction(STORE, 'readwrite');
        const s = tx.objectStore(STORE);
        let out = null;
        let failed = null;
        const get = s.get(key);
        get.onsuccess = () => {
          try {
            out = compute(get.result);
            if (out.write) s.put(out.value, key);
          } catch (e) {
            failed = e;
            tx.abort();
          }
        };
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(failed || tx.error);
        tx.onabort = () => reject(failed || tx.error || new Error('Saving was interrupted.'));
      });
    } catch (e) {
      if (retried || !lostConnection(e)) throw e;
      try {
        d.close();
      } catch {
        /* already closed */
      }
      forget(d);
      return readModifyWrite(key, compute, true);
    }
  }

  // Tells the other pages on this site that a record changed. A page never hears its own posts.
  let channel = null;
  const heard = new Map(); // record key -> that store's handler
  try {
    if (typeof BroadcastChannel === 'function') {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = (ev) => {
        const fn = ev && ev.data && heard.get(ev.data.key);
        if (fn) fn();
      };
    }
  } catch {
    channel = null; // no channel: saves are still safe, other pages just refresh later
  }
  const announce = (key) => {
    try {
      if (channel) channel.postMessage({ key });
    } catch {
      /* a closed channel only costs the other pages their early refresh */
    }
  };

  /**
   * One saved record under `key` (Zetapro's own is 'data'; another app on this site would use
   * its own key through ZetaproWebStore.create) with its in-memory copy and
   * the calls the app and the sync make. `themed` stores also paint the theme they hold.
   */
  function createStore(key, { themed = false } = {}) {
    let data = null;
    // The first read, shared by every call made while it runs: two reads could
    // otherwise each set `data`, and the later one would drop a change made to the
    // earlier copy in between. A failed read is forgotten, so the next call retries.
    let loading = null;
    // Goes up each time another page's save makes our copy stale, so a read that was
    // already on its way when that happened is not kept.
    let generation = 0;
    function current() {
      if (data) return Promise.resolve(data);
      if (!loading) {
        const gen = generation;
        loading = idb('readonly', (s) => s.get(key)).then(
          (stored) => {
            if (gen !== generation) return current(); // stale before it arrived: read again
            // A save that finished meanwhile already left a newer copy in `data`.
            if (!data) {
              data = DM.normalize(stored);
              for (const w of pending) data = w(data); // changes still waiting to be saved stay visible
            }
            // Ask the browser not to evict saved games under storage pressure.
            if (navigator.storage && navigator.storage.persist)
              navigator.storage.persist().catch(() => {
                /* the browser said no: the games are kept as before, they just aren't protected from eviction */
              });
            return data;
          },
          (e) => {
            loading = null;
            throw e;
          },
        );
      }
      return loading;
    }
    // Changes whose save failed. They stay in memory and ride along with the next save,
    // so a round isn't lost because one write ran out of space or lost its connection.
    let pending = [];
    /**
     * Applies `op` (record -> record) to the stored record and saves it. With `skipIfSame`
     * (a sync, which usually brings nothing new) an unchanged record is not rewritten.
     * Saves finish in the order they start.
     */
    function change(op, opts) {
      const run = applyChange(op, opts);
      busy = run.catch(() => {
        /* the caller of change() gets the error; readers only need to know it is over */
      });
      return run;
    }
    // The last change started. A read waits for it, so a load made while a round is
    // being saved sees that round.
    let busy = Promise.resolve();
    /** The newest copy: what is in memory once every change already started has finished. */
    async function latest() {
      await current();
      await busy;
      return data || current(); // another page may have saved in the meantime
    }
    async function applyChange(op, { skipIfSame = false } = {}) {
      const waiting = pending.slice();
      let out;
      try {
        out = await readModifyWrite(key, (stored) => {
          let d = DM.normalize(stored);
          for (const w of waiting) d = w(d);
          const next = op(d);
          return { value: next, write: !skipIfSame || waiting.length > 0 || DM.changedBy(d, next) };
        });
      } catch (e) {
        pending.push(op);
        try {
          data = op(await current()); // the page still shows the change; the next save carries it
        } catch {
          /* the record can't be read either: the change waits in `pending` */
        }
        throw e;
      }
      pending = pending.filter((w) => !waiting.includes(w));
      data = out.value;
      if (out.write) announce(key);
      return data;
    }
    const copy = (x) => JSON.parse(JSON.stringify(x));

    // Another page saved this record: forget our copy so the next call rereads it.
    const listeners = new Set();
    heard.set(key, () => {
      generation++;
      data = null;
      loading = null;
      for (const fn of listeners) {
        try {
          fn();
        } catch (e) {
          console.error('Zetapro: a storage listener failed:', e);
        }
      }
    });

    const store = {
      platform: 'web',
      async load() {
        return copy(await latest());
      },
      /**
       * Calls `fn` when another page (a second tab, say) has saved this record.
       * Returns a function that stops it.
       */
      onExternalChange(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      async addSession(s) {
        await change((d) => {
          DM.addSession(d, s);
          return d;
        });
        return s;
      },
      async updateSettings(patch) {
        const d = await change((rec) => {
          rec.settings = DM.applySettings(rec.settings, patch);
          return rec;
        });
        if (themed) applyTheme(d.settings.theme);
        return copy(d.settings);
      },
      async deleteSessions(keys) {
        return copy(await change((d) => DM.deleteSessions(d, keys)));
      },
      async restoreSessions(sessions) {
        return copy(await change((d) => DM.restoreSessions(d, sessions)));
      },
      async clearDevice() {
        return copy(await change((d) => DM.clearDevice(d)));
      },
      async mergeRemote(remote) {
        // Most syncs bring nothing new; then the stored copy isn't rewritten.
        return copy(await change((d) => DM.merge(d, remote), { skipIfSame: true }));
      },
      async reset() {
        if (
          !window.confirm(
            'Delete every saved game and all problem history? Settings are kept. If sync is on, this deletes them on your other devices too.',
          )
        )
          return false;
        await change((d) => {
          DM.reset(d);
          return d;
        });
        return true;
      },
      async exportCsv() {
        const name = `zetapro-problems-${new Date().toISOString().slice(0, 10)}.csv`;
        const url = URL.createObjectURL(new Blob([DM.toCsv(await latest())], { type: 'text/csv' }));
        const a = Object.assign(document.createElement('a'), { href: url, download: name });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        return name;
      },
      async openDataFolder() {},
      async getSyncConfig() {
        try {
          const c = JSON.parse(localStorage.getItem(SYNC_KEY) || '{}');
          return { repo: c.repo || '', token: c.token || '' };
        } catch {
          return { repo: '', token: '' };
        }
      },
      async setSyncConfig({ repo = '', token = '' }) {
        localStorage.setItem(SYNC_KEY, JSON.stringify({ repo, token }));
        return { repo, token };
      },
    };

    if (themed)
      current()
        .then((d) => applyTheme(d.settings.theme))
        .catch(() => {
          /* the page keeps its default look; app.js reports a storage failure when it loads the data */
        });
    return store;
  }
  window.zm = createStore('data', { themed: true });
  window.ZetaproWebStore = { create: createStore };

  // The desktop app themes via the OS; in a browser the page sets it itself.
  function applyTheme(theme) {
    const named = window.ZetaproThemes && window.ZetaproThemes.byId[theme];
    if (named || theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    window.dispatchEvent(new Event('zm-theme'));
  }
})();
