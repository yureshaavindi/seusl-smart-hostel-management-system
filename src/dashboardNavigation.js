export const dashboardMenuLabels = {
  Student: [
    'Overview', 'My Allocation', 'Complaints', 'Fee Records', 'Contact My Warden', 'Announcements',
    'Emergency Help', 'Hostel Rules', 'My Profile', 'Logout'
  ],
  Warden: [
    'Overview', 'Hostels & Rooms', 'Applications', 'Allocations', 'Complaints',
    'Fee Records', 'Student Messages', 'Announcements', 'Students', 'Emergency Help',
    'Contact Hostel Office', 'My Profile', 'Logout'
  ],
  Admin: [
    'Overview', 'Registrations', 'Hostels & Rooms', 'Applications', 'Allocations',
    'Complaints', 'Fee Records', 'Payment Settings', 'Contact Messages', 'Password Reset Requests', 'Registration Number Requests', 'Announcements', 'Users', 'Reports', 'Settings', 'My Profile', 'Logout'
  ]
};

const dashboardPages = {
  Student: new Set(dashboardMenuLabels.Student),
  Warden: new Set([...dashboardMenuLabels.Warden, 'Rooms', 'Students']),
  Admin: new Set([...dashboardMenuLabels.Admin, 'Rooms', 'Reconciliation'])
};

export function canNavigateToDashboardPage(role, page) {
  return dashboardPages[role]?.has(page) ?? false;
}
