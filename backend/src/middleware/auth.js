import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import HostelVilla from '../models/HostelVilla.js';
import { HOSTEL_TYPES, isHostelPolicyCompatible } from '../services/hostelSections.js';

export async function requireAuth(req, res, next) {
  const token = req.cookies?.seusl_session;
  if (!token) return res.status(401).json({ success: false, message: 'Authentication required.' });

  try {
    if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is not configured');
    const payload = jwt.verify(token, process.env.JWT_SECRET, { issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web' });
    const user = await User.findById(payload.sub).select('fullName registrationNumber email phone address gender role hostelType status isActive isRemoved assignedVilla studentRegistration allocationReviewStatus allocationReviewReason +tokenVersion');
    if (!user || user.isRemoved || user.status !== 'Approved' || !user.isActive || user.role !== payload.role || (payload.ver ?? 0) !== (user.tokenVersion ?? 0) || (user.role !== 'admin' && !['male', 'female'].includes(user.hostelType))) {
      return res.status(401).json({ success: false, message: 'This account is not authorized to access the portal.' });
    }
    req.user = user;
    return next();
  } catch {
    return res.status(401).json({ success: false, message: 'Authentication required.' });
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'You do not have permission to perform this action.' });
    }
    return next();
  };
}

// Use after requireAuth on villa-scoped operations. Admin/global scopes and
// student visibility remain the responsibility of their existing route checks.
export async function requireWardenAssignment(req, res, next) {
  if (req.user?.role !== 'warden') return next();
  const user = req.user;
  const deny = () => res.status(403).json({
    success: false, code: 'WARDEN_ASSIGNMENT_REQUIRED',
    message: 'A valid assigned hostel and villa are required for this operation. Contact the administrator.'
  });
  if (user.status !== 'Approved' || !user.isActive || user.isRemoved ||
      !HOSTEL_TYPES.includes(user.hostelType) || !['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'].includes(user.assignedVilla)) {
    return deny();
  }
  try {
    const villa = await HostelVilla.findOne({ hostelType: user.hostelType, name: user.assignedVilla })
      .select('hostelType name genderCategory').lean();
    if (villa?.name !== user.assignedVilla || !isHostelPolicyCompatible(villa, user.hostelType, user.gender)) return deny();
    return next();
  } catch (error) { return next(error); }
}
