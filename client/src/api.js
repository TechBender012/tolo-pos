// Tiny API client. The token lives in localStorage so a till survives a refresh;
// the till screen also signs people out after inactivity (see Till.jsx).
const TOKEN_KEY = 'tolo.token';
const USER_KEY = 'tolo.user';
const DEVICE_KEY = 'tolo.device';

const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

export const session = {
  get token() { return read(TOKEN_KEY); },
  get user() { return read(USER_KEY); },
  save(token, user) { write(TOKEN_KEY, token); write(USER_KEY, user); },
  clear() { write(TOKEN_KEY, null); write(USER_KEY, null); },
};

/** What this computer is: { type: 'till', till_id, name } or { type: 'office' }. */
export const device = {
  get: () => read(DEVICE_KEY),
  set: (d) => write(DEVICE_KEY, d),
};

let onExpired = () => {};
export const setOnExpired = (fn) => { onExpired = fn; };

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Cannot reach the POS server. Check that the server PC is on and the network cable is plugged in.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/auth/login') {
    session.clear();
    onExpired(data.error);
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// R1 234.56 — space for thousands, point for cents, as on most SA till slips.
export const R = (n) => {
  const v = Number(n || 0);
  const [whole, cents] = Math.abs(v).toFixed(2).split('.');
  return `${v < 0 ? '-' : ''}R${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}.${cents}`;
};
export const kg = (n) => `${Number(n || 0).toFixed(3)} kg`;
export const qtyLabel = (n, type) => (type === 'weight' ? kg(n) : `${Number(n)} ×`);
export const time = (d) => new Date(d).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' });
export const dateTime = (d) => new Date(d).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const todayISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
