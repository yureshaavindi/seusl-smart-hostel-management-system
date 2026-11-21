export function messageNotificationHref(notification, role) {
  if (!notification?.id || !notification?.messageId) return null;
  const routeByKind = {
    'student-warden-message': '/warden/messages',
    'warden-message-reply': '/student/messages'
  };
  const route = routeByKind[notification.kind];
  const expectedRole = notification.kind === 'student-warden-message' ? 'warden' : 'student';
  if (!route || String(role || '').toLowerCase() !== expectedRole) return null;
  const query = new URLSearchParams({
    conversation: String(notification.messageId),
    notification: String(notification.id)
  });
  return `${route}?${query}`;
}

export function announcementNotificationHref(notification, role) {
  if (!notification?.id || !notification?.announcementId) return null;
  const routeByRole = {
    student: '/student/announcements',
    warden: '/warden/announcements',
    admin: '/admin/announcements'
  };
  const route = routeByRole[String(role || '').toLowerCase()];
  if (!route) return null;
  const query = new URLSearchParams({
    announcement: String(notification.announcementId),
    notification: String(notification.id)
  });
  return `${route}?${query}`;
}

export function complaintNotificationHref(notification, role) {
  if (!notification?.id || !notification?.complaintId) return null;
  const routeByRole = {
    student: '/student/complaints',
    warden: '/warden/complaints',
    admin: '/admin/complaints'
  };
  const route = routeByRole[String(role || '').toLowerCase()];
  if (!route) return null;
  const query = new URLSearchParams({
    complaint: String(notification.complaintId),
    notification: String(notification.id)
  });
  return `${route}?${query}`;
}

export function paymentNotificationHref(notification, role) {
  if (!notification?.id || !notification?.paymentId) return null;
  const routeByRole = {
    student: '/student/fees',
    warden: '/warden/fees',
    admin: '/admin/fees'
  };
  const route = routeByRole[String(role || '').toLowerCase()];
  if (!route) return null;
  const query = new URLSearchParams({ payment: String(notification.paymentId), notification: String(notification.id) });
  return `${route}?${query}`;
}

export function registrationNotificationHref(notification, role) {
  if (!notification?.id || !notification?.registrationId) return null;
  const roleName = String(role || '').toLowerCase();
  const route = notification.kind === 'warden-application' && roleName === 'warden'
    ? '/warden/applications'
    : roleName === 'admin' && ['student-registration', 'warden-registration'].includes(notification.kind)
      ? '/admin/registrations'
      : null;
  if (!route) return null;
  const query = new URLSearchParams({ registration: String(notification.registrationId), notification: String(notification.id) });
  return `${route}?${query}`;
}

export function contactMessageNotificationHref(notification, role) {
  if (String(role || '').toLowerCase() !== 'admin' || !notification?.id || !notification?.contactMessageId) return null;
  const query = new URLSearchParams({ message: String(notification.contactMessageId), notification: String(notification.id) });
  return `/admin/contact-messages?${query}`;
}

export function ruleNotificationHref(notification, role) {
  if (!notification?.id || !notification?.ruleId) return null;
  const roleName = String(role || '').toLowerCase();
  if (!['student', 'warden', 'admin'].includes(roleName)) return null;
  const query = new URLSearchParams({ rule: String(notification.ruleId), notification: String(notification.id) });
  return `/${roleName}/hostel-rules?${query}`;
}

export function passwordResetRequestHref(notification, role) {
  if (String(role || '').toLowerCase() !== 'admin' || !notification?.id || !notification?.passwordResetRequestId) return null;
  const query = new URLSearchParams({
    request: String(notification.passwordResetRequestId),
    notification: String(notification.id)
  });
  return `/admin/password-reset-requests?${query}`;
}

export function registrationNumberChangeHref(notification, role) {
  if (!notification?.id || !notification?.registrationNumberChangeRequestId) return null;
  const name = String(role || '').toLowerCase();
  if (!['student', 'warden', 'admin'].includes(name)) return null;
  return name === 'admin' ? '/admin/registration-number-requests' : `/${name}/profile`;
}

export function portalNotificationHref(notification, role) {
  if (notification?.kind === 'registration-number-change') return registrationNumberChangeHref(notification, role);
  if (notification?.kind === 'announcement') return announcementNotificationHref(notification, role);
  if (['student-complaint', 'warden-complaint', 'complaint-update'].includes(notification?.kind)) return complaintNotificationHref(notification, role);
  if (notification?.kind === 'payment') return paymentNotificationHref(notification, role);
  if (['student-registration', 'warden-registration', 'warden-application'].includes(notification?.kind)) return registrationNotificationHref(notification, role);
  if (notification?.kind === 'contact-message') return contactMessageNotificationHref(notification, role);
  if (notification?.kind === 'hostel-rule') return ruleNotificationHref(notification, role);
  if (notification?.kind === 'password-reset-request') return passwordResetRequestHref(notification, role);
  return messageNotificationHref(notification, role);
}
