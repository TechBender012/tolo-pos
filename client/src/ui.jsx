import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

/** Load data from the API, with reload(). */
export function useApi(path, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try { setData(await api(path)); setError(null); }
    catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, [path]);
  useEffect(() => { reload(); }, [reload, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, loading, reload, setData };
}

export function Modal({ title, onClose, children, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    ref.current?.querySelector('input,select,textarea,button')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-head">
          <h2>{title}</h2>
          {onClose && <button className="btn-icon" onClick={onClose} aria-label="Close">✕</button>}
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function ErrorNote({ error }) {
  return error ? <div className="error-note" role="alert">{error}</div> : null;
}

/** Run an async action with busy + error state. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = useCallback(async (fn) => {
    setBusy(true); setError(null);
    try { return await fn(); }
    catch (e) { setError(e.message); return undefined; }
    finally { setBusy(false); }
  }, []);
  return { busy, error, setError, run };
}

/** Touch keypad for PINs, weights and cash. */
export function Keypad({ onKey, decimal }) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', decimal ? '.' : 'C', '0', '⌫'];
  return (
    <div className="keypad">
      {keys.map((k) => (
        <button type="button" key={k} className="key" onClick={() => onKey(k)}
          aria-label={k === '⌫' ? 'Delete' : k === 'C' ? 'Clear' : k}>
          {k}
        </button>
      ))}
    </div>
  );
}

export function applyKey(value, k, { maxLen = 10, decimals = 3 } = {}) {
  if (k === '⌫') return value.slice(0, -1);
  if (k === 'C') return '';
  if (k === '.') return value.includes('.') ? value : (value || '0') + '.';
  if (value.length >= maxLen) return value;
  const next = value + k;
  const [, dec] = next.split('.');
  if (dec && dec.length > decimals) return value;
  return next;
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}
