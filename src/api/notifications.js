import { apiRequest } from './client.js';

export async function markNotificationRead(notificationId) {
  if (!notificationId) return;
  const result = await apiRequest(`/notifications/${encodeURIComponent(notificationId)}/read`, { method: 'PATCH' });
  window.dispatchEvent(new Event('portal-notifications-refresh'));
  return result;
}
