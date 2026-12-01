import { useCallback, useEffect, useState } from 'react';
import { api, session, device, setOnExpired } from './api.js';
import { Login, DeviceSetup } from './Login.jsx';
import Till from './Till.jsx';
import Office from './office/Office.jsx';

export default function App() {
  const [info, setInfo] = useState(null);
  const [infoError, setInfoError] = useState(null);
  const [dev, setDev] = useState(device.get());
  const [user, setUser] = useState(session.user);
  const [notice, setNotice] = useState(null);
  const [view, setView] = useState(null); // 'till' | 'office' for Managers at a till

  useEffect(() => {
    api('/public/info').then(setInfo).catch((e) => setInfoError(e.message));
  }, []);

  const logout = useCallback((message) => {
    session.clear();
    setUser(null);
    setView(null);
    setNotice(typeof message === 'string' ? message : null);
  }, []);

  useEffect(() => { setOnExpired((msg) => logout(msg || 'Please sign in again.')); }, [logout]);

  if (infoError) {
    return (
      <div className="fatal">
        <h1>Cannot reach the POS server</h1>
        <p>{infoError}</p>
        <button className="btn btn-primary btn-big" onClick={() => window.location.reload()}>Try again</button>
      </div>
    );
  }
  if (!info) return <div className="fatal"><p>Loading…</p></div>;

  if (!dev || (dev.type === 'till' && !info.tills.some((t) => t.till_id === dev.till_id))) {
    return <DeviceSetup info={info} onPick={(d) => { device.set(d); setDev(d); }} />;
  }
  if (!user) {
    return (
      <Login info={info} dev={dev} notice={notice}
        onLogin={(u) => { setUser(u); setNotice(null); }}
        onChangeDevice={() => { device.set(null); setDev(null); }} />
    );
  }

  const atTill = dev.type === 'till' && Boolean(user.till);
  if (atTill && view !== 'office') {
    return <Till user={user} onLogout={logout} onOpenOffice={() => setView('office')} />;
  }
  return <Office user={user} onLogout={logout} onBackToTill={atTill ? () => setView('till') : null} />;
}
