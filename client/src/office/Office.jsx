import { useEffect, useState } from 'react';
import { api, session } from '../api.js';
import { useApi } from '../ui.jsx';
import Dashboard from './Dashboard.jsx';
import TillsPage from './TillsPage.jsx';
import SalesPage from './SalesPage.jsx';
import ProductsPage from './ProductsPage.jsx';
import StockPage from './StockPage.jsx';
import SuppliersPage from './SuppliersPage.jsx';
import StaffPage from './StaffPage.jsx';
import AuditPage from './AuditPage.jsx';
import SettingsPage from './SettingsPage.jsx';
import NotificationsPage from './NotificationsPage.jsx';

const PAGES = [
  { id: 'dashboard', label: 'Today', perm: 'view_reports', C: Dashboard },
  { id: 'notifications', label: 'Alerts', perm: 'receive_notifications', C: NotificationsPage },
  { id: 'tills', label: 'Tills & cash-up', perm: 'open_close_till', C: TillsPage },
  { id: 'sales', label: 'Sales', perm: 'view_reports', C: SalesPage },
  { id: 'products', label: 'Products & prices', perm: 'manage_products', C: ProductsPage },
  { id: 'stock', label: 'Stock', perm: 'adjust_stock', C: StockPage },
  { id: 'suppliers', label: 'Suppliers & partners', perm: 'manage_suppliers', C: SuppliersPage },
  { id: 'staff', label: 'Staff', perm: 'manage_staff', C: StaffPage },
  { id: 'audit', label: 'Audit log', perm: 'view_audit', C: AuditPage },
  { id: 'settings', label: 'Settings', perm: 'manage_settings', C: SettingsPage },
];

export default function Office({ user, onLogout, onBackToTill }) {
  const pages = PAGES.filter((p) => user.permissions.includes(p.perm));
  const [page, setPage] = useState(pages[0]?.id);
  const [menuOpen, setMenuOpen] = useState(false);
  const { data: settings } = useApi('/settings');
  const isOwner = user.permissions.includes('receive_notifications');
  const [unread, setUnread] = useState(0);
  const [toast, setToast] = useState(null);
  const [live, setLive] = useState(false);

  // ---- Owner-only live alerts ----
  useEffect(() => {
    if (!isOwner) return undefined;
    api('/notifications?unread=1').then((r) => setUnread(r.unread)).catch(() => {});
    const es = new EventSource(`/api/notifications/stream?token=${encodeURIComponent(session.token)}`);
    es.addEventListener('ready', () => setLive(true));
    es.onerror = () => setLive(false);
    es.addEventListener('notification', (e) => {
      const n = JSON.parse(e.data);
      setUnread((u) => u + 1);
      setToast(n);
      setTimeout(() => setToast((t) => (t?.notification_id === n.notification_id ? null : t)), 8000);
      if ('Notification' in window && Notification.permission === 'granted') {
        try { new Notification(n.title, { body: n.body || '', icon: '/tolo-logo.jpeg', tag: n.notification_id }); } catch { /* some phones need a service worker */ }
      }
    });
    return () => es.close();
  }, [isOwner]);

  const Current = pages.find((p) => p.id === page)?.C;
  const go = (id) => { setPage(id); setMenuOpen(false); };

  return (
    <div className="office">
      <header className="office-head">
        <button className="btn-icon menu-btn" onClick={() => setMenuOpen((o) => !o)} aria-label="Menu">☰</button>
        <img src="/tolo-logo.jpeg" alt="" className="office-logo" />
        <strong>{settings?.store_name || 'Tolo Butcher'}</strong>
        <span className="office-spacer" />
        {isOwner && (
          <button className="bell" onClick={() => go('notifications')} aria-label={`${unread} unread alerts`}>
            <span aria-hidden>🔔</span>{unread > 0 && <span className="bell-count">{unread}</span>}
            <span className={`live-dot ${live ? 'on' : ''}`} title={live ? 'Live' : 'Reconnecting…'} />
          </button>
        )}
        <span className="office-user">{user.name} · {user.role_name}</span>
        {onBackToTill && <button className="btn btn-small" onClick={onBackToTill}>Till</button>}
        <button className="btn btn-small" onClick={() => onLogout()}>Sign out</button>
      </header>
      <div className="office-body">
        <nav className={`office-nav ${menuOpen ? 'open' : ''}`}>
          {pages.map((p) => (
            <button key={p.id} className={page === p.id ? 'on' : ''} onClick={() => go(p.id)}>
              {p.label}{p.id === 'notifications' && unread > 0 ? ` (${unread})` : ''}
            </button>
          ))}
        </nav>
        <main className="office-main">
          {Current ? <Current user={user} unread={unread} onUnreadChange={setUnread} /> : <p>No pages available for your role.</p>}
        </main>
      </div>
      {toast && (
        <button className={`toast toast-${toast.severity}`} onClick={() => { go('notifications'); setToast(null); }}>
          <strong>{toast.title}</strong>
          {toast.body && <span>{toast.body}</span>}
        </button>
      )}
    </div>
  );
}
