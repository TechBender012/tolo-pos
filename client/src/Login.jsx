import { useState } from 'react';
import { api, session } from './api.js';
import { Keypad, applyKey, ErrorNote } from './ui.jsx';

export function DeviceSetup({ info, onPick }) {
  return (
    <div className="login">
      <div className="login-brand">
        <img src="/tolo-logo.jpeg" alt={`${info.store_name} logo`} />
      </div>
      <div className="login-panel">
        <h1>Set up this computer</h1>
        <p className="muted">Choose what this computer is used for. You only do this once per computer.</p>
        <div className="device-options">
          {info.tills.map((t) => (
            <button key={t.till_id} className="btn btn-big" onClick={() => onPick({ type: 'till', till_id: t.till_id, name: t.name })}>
              {t.name}
            </button>
          ))}
          <button className="btn btn-big btn-ghost" onClick={() => onPick({ type: 'office', name: 'Back office' })}>
            Back office (Owner / Manager)
          </button>
        </div>
      </div>
    </div>
  );
}

export function Login({ info, dev, onLogin, onChangeDevice, notice }) {
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [focus, setFocus] = useState('code');
  const [error, setError] = useState(notice || null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e?.preventDefault();
    if (!code || !pin) { setError('Enter your employee code and PIN'); return; }
    setBusy(true); setError(null);
    try {
      const r = await api('/auth/login', { method: 'POST', body: { employee_code: code, pin, till_id: dev.type === 'till' ? dev.till_id : undefined } });
      session.save(r.token, r.user);
      onLogin(r.user);
    } catch (err) {
      setError(err.message);
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const onKey = (k) => {
    if (focus === 'code') setCode((v) => applyKey(v, k, { maxLen: 8 }));
    else setPin((v) => applyKey(v, k, { maxLen: 8 }));
  };

  return (
    <div className="login">
      <div className="login-brand">
        <img src="/tolo-logo.jpeg" alt={`${info.store_name} logo`} />
        <span className="login-caption">Point of sale</span>
      </div>
      <form className="login-panel" onSubmit={submit}>
        <div className="login-device">
          <span>{dev.name}</span>
          <button type="button" className="link" onClick={onChangeDevice}>Change</button>
        </div>
        <h1>Staff sign in</h1>
        <label className="field">
          <span className="field-label">Employee code</span>
          <input className={`input-big ${focus === 'code' ? 'focused' : ''}`} inputMode="numeric" autoComplete="off"
            value={code} onFocus={() => setFocus('code')} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))} />
        </label>
        <label className="field">
          <span className="field-label">PIN</span>
          <input className={`input-big ${focus === 'pin' ? 'focused' : ''}`} type="password" inputMode="numeric" autoComplete="off"
            value={pin} onFocus={() => setFocus('pin')} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} />
        </label>
        <Keypad onKey={onKey} />
        <ErrorNote error={error} />
        <button className="btn btn-primary btn-big" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
