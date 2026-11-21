export function adminDirectoryFilters(preset = {}) {
  return {
    role: preset.role || 'student',
    status: preset.status || 'all',
    hostelType: preset.hostelType || 'all'
  };
}
