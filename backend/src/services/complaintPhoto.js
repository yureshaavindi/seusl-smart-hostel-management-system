import { createImageUpload } from './imageUpload.js';

export { normalizeUploadImage as normalizeComplaintPhoto } from './imageUpload.js';

export const parseComplaintUpload = createImageUpload({
  field: 'photo',
  maxFields: 4,
  sizeMessage: 'The complaint photo must be 3 MB or smaller.',
  formatMessage: 'Upload one JPEG, PNG, or WebP photo.'
});
