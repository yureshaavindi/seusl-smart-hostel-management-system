import PortalNotification from '../models/PortalNotification.js';
import WardenMessage, { pendingWardenAssignment } from '../models/WardenMessage.js';

export function newWardenMessageNotification(conversation, recipient) {
  return {
    recipient,
    kind: 'student-warden-message',
    title: 'New student message',
    body: `New message from a student in ${conversation.villa}.`,
    message: conversation._id
  };
}

export async function deliverPendingWardenMessages(warden, session) {
  const pending = {
    hostelType: warden.hostelType,
    villa: warden.assignedVilla,
    status: pendingWardenAssignment,
    warden: null,
    studentDeletedAt: { $exists: false }
  };
  const messages = await WardenMessage.find(pending).select('_id villa').session(session).lean();
  if (!messages.length) return;

  await WardenMessage.updateMany({ ...pending, _id: { $in: messages.map(message => message._id) } }, {
    $set: { warden: warden._id, status: 'New' }
  }, { session });
  await PortalNotification.create(messages.map(message => newWardenMessageNotification(message, warden._id)), {
    session, ordered: true
  });
}
