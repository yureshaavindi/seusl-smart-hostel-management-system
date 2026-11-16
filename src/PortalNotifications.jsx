import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { apiRequest } from './api/client.js';
import { markNotificationRead } from './api/notifications.js';
import { portalNotificationHref } from './portalMessageNavigation.js';

export default function PortalNotifications({ role }) {
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    let requestSequence = 0;
    const load = async () => {
      const sequence = ++requestSequence;
      try {
        const result = await apiRequest('/notifications');
        if (active && sequence === requestSequence) {
          setNotifications(result.notifications);
          setUnreadCount(result.unreadCount);
          setError('');
        }
      } catch (requestError) {
        if (active && sequence === requestSequence) setError(formErrorMessage(requestError));
      }
    };
    void load();
    const timer = setInterval(() => void load(), 15000);
    const refreshOnOpen = () => void load();
    window.addEventListener('portal-notifications-refresh', refreshOnOpen);
    return () => { active = false; clearInterval(timer); window.removeEventListener('portal-notifications-refresh', refreshOnOpen); };
  }, []);

  const markAllRead = async () => {
    setError('');
    setNotice('');
    try {
      await apiRequest('/notifications/read-all', { method: 'PATCH' });
      const readAt = new Date().toISOString();
      setNotifications(items => items.map(item => ({ ...item, readAt: item.readAt || readAt })));
      setNotice('All notifications marked as read.');
      setUnreadCount(0);
      window.dispatchEvent(new Event('portal-notifications-refresh'));
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    }
  };

  const clearNotifications = async () => {
    if (!window.confirm('Clear notifications from your history? This affects only your account.')) return;
    setError('');
    setNotice('');
    try {
      await apiRequest('/notifications/clear', { method: 'DELETE' });
      setNotifications([]);
      setUnreadCount(0);
      setNotice('Your notifications were cleared.');
      window.dispatchEvent(new Event('portal-notifications-refresh'));
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    }
  };

  const openNotification = async (event, notification, href) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setError('');
    setNotice('');
    try {
      const result = await markNotificationRead(notification.id);
      setNotifications(items => items.map(item =>
        item.id === notification.id ? { ...item, readAt: item.readAt || result.notification.readAt } : item
      ));
      if (!notification.readAt) setUnreadCount(count => Math.max(0, count - 1));
      setOpen(false);
      window.location.assign(href);
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    }
  };

  return <div className="notification-menu">
    <button className="icon-button notification-trigger" title="Notifications" aria-label={`Notifications, ${unreadCount} unread`} aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <Bell size={20}/>{unreadCount > 0 && <span className="notification-count">{unreadCount > 99 ? '99+' : unreadCount}</span>}
    </button>
    {open && <div className="notification-popover" role="dialog" aria-label="Notifications">
      <div className="notification-popover-heading"><b>Notifications</b><span>{unreadCount} unread</span></div>
      <div className="notification-actions"><button type="button" className="link" disabled={!unreadCount} onClick={() => void markAllRead()}>Mark all as read</button><button type="button" className="link" disabled={!notifications.length} onClick={() => void clearNotifications()}>Clear notifications</button></div>
      {error && <p className="api-message error" role="alert">{error}</p>}
      {notice && <p className="api-message success" role="status">{notice}</p>}
      {!notifications.length ? <p className="empty">No notifications available.</p> : notifications.map(notification => {
        const href = portalNotificationHref(notification, role);
        const content = <><b>{notification.title}</b><span>{notification.body}</span><time>{new Date(notification.createdAt).toLocaleString()}</time></>;
        const className = `notification-item ${href ? 'notification-link' : ''} ${notification.readAt ? 'read' : 'unread'}`;
        return href
          ? <a className={className} key={notification.id} href={href} onClick={event => void openNotification(event, notification, href)}>{content}</a>
          : <div className={`${className} notification-unavailable`} key={notification.id} aria-disabled="true">{content}<small role="status">This notification’s linked record is unavailable or you do not have access.</small></div>;
      })}
    </div>}
  </div>;
}
