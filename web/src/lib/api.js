/** Thin client for the FastAPI backend. Same origin; GET responses cached. */

const cache = new Map();

async function request(path, opts = {}) {
  const res = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json()).detail; } catch { /* not json */ }
    throw new Error(`${opts.method || 'GET'} ${path} → ${res.status}${detail ? `: ${JSON.stringify(detail)}` : ''}`);
  }
  return res.json();
}

export function get(path) {
  if (!cache.has(path)) cache.set(path, request(path).catch(err => { cache.delete(path); throw err; }));
  return cache.get(path);
}

export const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) });

export const api = {
  meta: () => get('/api/meta'),
  schema: () => get('/api/schema'),
  table: (name, limit = 500) => get(`/api/data/${name}?limit=${limit}`),
  evaluate: (req) => post('/api/evaluate', req),
  sensitivity: (req) => post('/api/sensitivity', req),
  volumeCurve: (req) => post('/api/volume-curve', req),
};

/** Debounce that keeps only the latest call and drops stale responses. */
export function latest(fn, wait = 120) {
  let timer = null, seq = 0;
  return (...args) => new Promise((resolve, reject) => {
    clearTimeout(timer);
    const my = ++seq;
    timer = setTimeout(async () => {
      try {
        const out = await fn(...args);
        if (my === seq) resolve(out);
      } catch (e) { if (my === seq) reject(e); }
    }, wait);
  });
}
