import multer from 'multer';

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

export function createImageUpload({ field, maxFields, sizeMessage, formatMessage }) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_IMAGE_BYTES + 1, files: 1, fields: maxFields, fieldSize: 8192 }
  }).single(field);
  return (req, res, next) => {
    if (!req.is('multipart/form-data')) return next();
    upload(req, res, error => {
      if (error?.code === 'LIMIT_FILE_SIZE' || req.file?.size > MAX_IMAGE_BYTES) {
        return res.status(413).json({ success: false, message: sizeMessage });
      }
      if (error) return res.status(400).json({ success: false, message: formatMessage });
      return next();
    });
  };
}

export async function normalizeUploadImage(bytes) {
  // The native image processor is only required when an image is submitted.
  const { default: sharp } = await import('sharp').catch(cause => {
    throw Object.assign(new Error('Image processor could not load.', { cause }), { code: 'PHOTO_PROCESSOR_UNAVAILABLE' });
  });
  const photo = sharp(bytes, { limitInputPixels: 16_000_000, failOn: 'warning' });
  const { format, pages } = await photo.metadata();
  if (!['jpeg', 'png', 'webp'].includes(format) || pages > 1) throw new Error('Unsupported uploaded image');
  return photo.rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 82 })
    .toBuffer();
}
