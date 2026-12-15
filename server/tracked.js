// Change tracking for the in-memory database (used by the Cloudflare store).
//
// The API keeps all its data in one plain object, `db`, and mutates it
// freely (db.players[id].name = …, board[pid] = …, list.push(…)). On Node the
// whole object is written to one JSON file. On Cloudflare each record is its
// own SQLite row, keyed (top, sub) – e.g. ('players', '<playerId>') or
// ('boards', 'tideDaily:2026-12-15') – so a request must only write the rows
// it touched. trackChanges() wraps `db` in proxies that note which (top, sub)
// pairs were changed at any depth; takeChanges() hands them over.

const RAW = Symbol('raw');
export const SCALAR = '\u0001'; // the `sub` of a top-level value that isn't a map
const isObj = (v) => v !== null && typeof v === 'object';
const unwrap = (v) => (isObj(v) && v[RAW]) || v;

export function trackChanges(root) {
  const dirtyTops = new Set(); // top-level keys replaced or deleted wholesale
  const dirty = new Map(); // top → Set(sub)
  const proxies = new WeakMap(); // raw object → its proxy (each object belongs to one record)

  const mark = (top, sub) => {
    if (!dirty.has(top)) dirty.set(top, new Set());
    dirty.get(top).add(sub);
  };

  /** A proxy that marks (top, sub) whenever anything inside it changes. */
  function deep(obj, top, sub) {
    const t = unwrap(obj);
    let p = proxies.get(t);
    if (p) return p;
    p = new Proxy(t, {
      get(target, k, recv) {
        if (k === RAW) return target;
        const v = Reflect.get(target, k, recv);
        return isObj(v) ? deep(v, top, sub) : v;
      },
      set(target, k, v) { mark(top, sub); target[k] = unwrap(v); return true; },
      deleteProperty(target, k) { mark(top, sub); delete target[k]; return true; },
      defineProperty(target, k, d) { mark(top, sub); return Reflect.defineProperty(target, k, 'value' in d ? { ...d, value: unwrap(d.value) } : d); },
    });
    proxies.set(t, p);
    return p;
  }

  /** A top-level map (db.players, db.boards…): its keys are the rows. */
  const collections = new Map();
  function collection(map, top) {
    let p = collections.get(top);
    if (p && p[RAW] === map) return p;
    p = new Proxy(map, {
      get(target, k, recv) {
        if (k === RAW) return target;
        const v = Reflect.get(target, k, recv);
        return isObj(v) && typeof k === 'string' ? deep(v, top, k) : v;
      },
      set(target, k, v) { mark(top, k); target[k] = unwrap(v); return true; },
      deleteProperty(target, k) { mark(top, k); delete target[k]; return true; },
      defineProperty(target, k, d) { mark(top, k); return Reflect.defineProperty(target, k, 'value' in d ? { ...d, value: unwrap(d.value) } : d); },
    });
    collections.set(top, p);
    return p;
  }

  const isMap = (v) => isObj(v) && !Array.isArray(v);
  const db = new Proxy(root, {
    get(target, k, recv) {
      if (k === RAW) return target;
      const v = Reflect.get(target, k, recv);
      if (typeof k !== 'string') return v;
      if (isMap(v)) return collection(v, k);
      return isObj(v) ? deep(v, k, SCALAR) : v;
    },
    set(target, k, v) { dirtyTops.add(k); target[k] = unwrap(v); return true; },
    deleteProperty(target, k) { dirtyTops.add(k); delete target[k]; return true; },
  });

  /**
   * Everything changed since the last call, as row operations:
   * [{ top, sub, value }] where value === undefined means "delete the row",
   * plus `clear` – top-level keys whose rows must all be dropped first.
   */
  function takeChanges() {
    const clear = [...dirtyTops];
    const rows = [];
    for (const top of clear) {
      const v = root[top];
      if (isMap(v)) for (const [sub, val] of Object.entries(v)) rows.push({ top, sub, value: val });
      else if (v !== undefined) rows.push({ top, sub: SCALAR, value: v });
      dirty.delete(top);
    }
    for (const [top, subs] of dirty) {
      const v = root[top];
      for (const sub of subs) rows.push({ top, sub, value: sub === SCALAR ? (isMap(v) ? undefined : v) : isMap(v) ? v[sub] : undefined });
    }
    dirtyTops.clear();
    dirty.clear();
    return { clear, rows };
  }

  return { db, takeChanges };
}

/** Rebuilds the plain db object from stored rows. */
export function fromRows(rows) {
  const db = {};
  for (const { top, sub, v } of rows) {
    const val = JSON.parse(v);
    if (sub === SCALAR) db[top] = val;
    else (db[top] ||= {})[sub] = val;
  }
  return db;
}
