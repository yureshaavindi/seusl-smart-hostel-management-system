export function isVisibleRegistrationNotification(notification, registrationStatusById) {
  if (!notification?.registration) return true;
  return registrationStatusById.get(String(notification.registration)) === 'Pending Approval';
}
