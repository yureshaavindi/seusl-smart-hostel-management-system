export const HOSTEL_TYPES = Object.freeze(['male', 'female']);

export function hostelTypeForGender(gender) {
  if (gender === 'Male') return 'male';
  if (gender === 'Female') return 'female';
  return null;
}

export function configuredGenderForHostel(hostelType) {
  if (hostelType === 'male') return 'boys';
  if (hostelType === 'female') return 'girls';
  return null;
}

export function isHostelPolicyCompatible(hostel, hostelType, gender) {
  return Boolean(hostel && hostel.hostelType === hostelType &&
    hostel.genderCategory === configuredGenderForHostel(hostelType) &&
    hostelTypeForGender(gender) === hostelType);
}
