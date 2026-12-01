import { useEffect, useState } from 'react';
import { api, dateTime } from '../api.js';
import { useApi, Empty } from '../ui.jsx';

export default function NotificationsPage({ unread, onUnreadChange }) {
  const { data, reload } = useApi('/notifications');
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  useEffect(() => { reload(); }, [unread, reload]);

  const markAll = async () => { await api('/notifications/read', { method: 'POST', body: {} }); onUnreadChange(0); reload(); };
  const markOne = async (n) => {
    if (n.read_at) return;
    await api('/notifications/read', { method: 'POST', body: { id: n.notification_id } });
    onUnreadChange((u) => Math.max(0, u - 1)); reload();
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>Alerts</h1>
        {perm === 'default' && <button className="btn" onClick={async () => setPerm(await Notification.requestPermission())}>Pop-up alerts on this device</button>}
        <button className="btn btn-small" onClick={markAll}>Mark all read</button>
      </div>
      <p className="muted">Only the Owner sees these: voids, cash-ups, stock write-offs, price changes, low stock and locked accounts.</p>
      <section className="card">
        {data?.items?.length ? data.items.map((n) => (
          <button key={n.notification_id} className={`alert alert-${n.severity} ${n.read_at ? 'read' : ''}`} onClick={() => markOne(n)}>
            <div className="row"><strong>{n.title}</strong><span className="muted">{dateTime(n.created_at)}</span></div>
            {n.body && <span>{n.body}</span>}
          </button>
        )) : <Empty>No alerts yet.</Empty>}
      </section>
    </div>
  );
}
