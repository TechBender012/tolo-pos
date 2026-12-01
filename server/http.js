export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Lets async route handlers throw instead of calling next(err). */
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  // Raised by our database triggers: a rule was broken, show the reason.
  if (err.code === 'P0001') return res.status(409).json({ error: err.message });
  if (err.code === '23505') return res.status(409).json({ error: 'That already exists (duplicate code or name).' });
  if (err.code === '23514') return res.status(400).json({ error: 'Some of the values are not allowed.' });
  if (err.code === '22P02') return res.status(400).json({ error: 'Invalid id or value.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server. Nothing was saved.' });
}

/** Small input helpers so bad data is rejected with a clear message. */
export function num(v, name, { min = -Infinity, max = Infinity, integer = false } = {}) {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || !Number.isFinite(n)) throw new HttpError(400, `${name} must be a number`);
  if (integer && !Number.isInteger(n)) throw new HttpError(400, `${name} must be a whole number`);
  if (n < min || n > max) throw new HttpError(400, `${name} is out of range`);
  return n;
}

export function text(v, name, { required = true, max = 500 } = {}) {
  const s = v === undefined || v === null ? '' : String(v).trim();
  if (required && !s) throw new HttpError(400, `${name} is required`);
  if (s.length > max) throw new HttpError(400, `${name} is too long`);
  return s || null;
}
