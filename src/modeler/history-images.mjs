/** The pictures 3D Nowdz's undo history refers to (modeler-ui.mjs): a texture or reference picture is often megabytes,
 * so an undo step holds a short key ("pool:7") in its place and the picture is kept here once.
 *
 * A key always names the same picture, for as long as anything may hold it: keys come from a counter that only goes
 * up, never from how many pictures are kept, so forgetting pictures (`prune`) can never make a new picture take the
 * key of one still in use. (Numbering by count did exactly that once pictures were forgotten: steps and saved drafts
 * then gave textures the wrong picture, or text that is no picture at all, and the textures were dropped.) */
export function createImagePool() {
  const pool = new Map(), keys = new Map();
  let last = 0;
  const number = key => { const m = /^pool:(\d+)$/.exec(key); return m ? Number(m[1]) : 0; };
  return {
    /** The key of a picture, made the first time it is seen. */
    key(src) {
      let key = keys.get(src);
      if (!key) { key = `pool:${++last}`; keys.set(src, key); pool.set(key, src); }
      return key;
    },
    /** The picture a key names (undefined when it was never kept here). */
    get: key => pool.get(key),
    /** Keep the pictures of a saved history ([[key, src]], as `entries` gives), under their own keys. */
    load(entries) {
      for (const [key, src] of entries ?? []) {
        if (typeof key !== 'string' || typeof src !== 'string') continue;
        pool.set(key, src); if (!keys.has(src)) keys.set(src, key);
        last = Math.max(last, number(key));
      }
    },
    entries: () => [...pool],
    get size() { return pool.size; },
    /** Forget every picture whose key and picture `keep` has neither of. */
    prune(keep) {
      for (const [key, src] of pool) if (!keep.has(key) && !keep.has(src)) { pool.delete(key); if (keys.get(src) === key) keys.delete(src); }
    },
  };
}
