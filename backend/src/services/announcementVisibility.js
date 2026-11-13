function absentOrNull(field) {
  return { $or: [{ [field]: { $exists: false } }, { [field]: null }] };
}

function announcementFieldAbsentOrNull(announcement, field) {
  return announcement[field] === undefined || announcement[field] === null;
}

function announcementMatchesScope(announcement, hostelType, villa) {
  if (!hostelType || !villa) {
    return announcementFieldAbsentOrNull(announcement, 'hostelType')
      && announcementFieldAbsentOrNull(announcement, 'villa');
  }
  return (
    (announcementFieldAbsentOrNull(announcement, 'hostelType')
      && announcementFieldAbsentOrNull(announcement, 'villa'))
    || (announcement.hostelType === hostelType
      && (announcementFieldAbsentOrNull(announcement, 'villa') || announcement.villa === villa))
  );
}

function scopeForUser(hostelType, villa) {
  if (!hostelType || !villa) {
    return {
      $and: [
        absentOrNull('hostelType'),
        absentOrNull('villa')
      ]
    };
  }
  return {
    $or: [
      {
        $and: [
          absentOrNull('hostelType'),
          absentOrNull('villa')
        ]
      },
      {
        hostelType,
        $or: [
          absentOrNull('villa'),
          { villa }
        ]
      }
    ]
  };
}

export function visibleAnnouncementQuery(user, allocation) {
  if (user.role === 'admin') return {};

  if (user.role === 'warden') {
    const assignedVilla = user.assignedVilla;
    const adminAnnouncements = {
      authorRole: 'admin',
      targetAudience: { $in: ['all', 'wardens'] },
      ...(user.hostelType && assignedVilla
        ? scopeForUser(user.hostelType, assignedVilla)
        : {
          $and: [
            absentOrNull('hostelType'),
            absentOrNull('villa')
          ]
        })
    };
    return {
      $or: [
        adminAnnouncements,
        { author: user._id }
      ]
    };
  }

  const audience = { targetAudience: { $in: ['all', 'students'] } };
  if (!allocation) {
    return {
      ...audience,
      $and: [
        absentOrNull('hostelType'),
        absentOrNull('villa')
      ]
    };
  }
  return {
    ...audience,
    ...scopeForUser(allocation.hostelType, allocation.villa)
  };
}

export function announcementIsVisibleToUser(announcement, user, allocation) {
  if (user.role === 'admin') return true;

  if (user.role === 'warden') {
    const announcementAuthor = announcement.author?._id || announcement.author;
    if (String(announcementAuthor) === String(user._id)) return true;
    if (announcement.authorRole !== 'admin') return false;
    if (!['all', 'wardens'].includes(announcement.targetAudience)) return false;
    return announcementMatchesScope(announcement, user.hostelType, user.assignedVilla);
  }

  if (!['all', 'students'].includes(announcement.targetAudience)) return false;
  if (!allocation) {
    return announcementFieldAbsentOrNull(announcement, 'hostelType')
      && announcementFieldAbsentOrNull(announcement, 'villa');
  }
  return announcementMatchesScope(announcement, allocation.hostelType, allocation.villa);
}
