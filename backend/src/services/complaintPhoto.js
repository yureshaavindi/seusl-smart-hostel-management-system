import multer from 'multer';
import sharp from 'sharp';

const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES + 1, files: 1, fields: 4, fieldSize: 8192 }
}).single('photo');

export function parseComplaintUpload(req, res, next) {
  if (!req.is('multipart/form-data')) return next();
  return upload(req, res, error => {
    if (error?.code === 'LIMIT_FILE_SIZE' || req.file?.size > MAX_PHOTO_BYTES) {
      return res.status(413).json({ success: false, message: 'The complaint photo must be 3 MB or smaller.' });
    }
    if (error) return res.status(400).json({ success: false, message: 'Upload one JPEG, PNG, or WebP photo.' });
    return next();
  });
}

export async function normalizeComplaintPhoto(bytes) {
  const photo = sharp(bytes, { limitInputPixels: 16_000_000, failOn: 'warning' });
  const { format, pages } = await photo.metadata();
  if (!['jpeg', 'png', 'webp'].includes(format) || pages > 1) throw new Error('Unsupported complaint photo');
  return photo.rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 82 })
    .toBuffer();
}
