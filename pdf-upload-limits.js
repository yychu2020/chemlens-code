export const MIB_BYTES = 1024 * 1024;
export const DEFAULT_PDF_UPLOAD_BYTES = 25 * MIB_BYTES;
export const LOCAL_PDF_UPLOAD_BYTES = 45 * MIB_BYTES;
export const PDF_FORM_OVERHEAD_BYTES = 6 * MIB_BYTES;
export const PDF_TRANSFER_TIMEOUT_MS = 300_000;

export const pdfUploadLimit = env => env.CHEMLENS_LARGE_PDF_UPLOADS === '1'
  ? LOCAL_PDF_UPLOAD_BYTES : DEFAULT_PDF_UPLOAD_BYTES;

export const pdfUploadLabel = bytes => (bytes / MIB_BYTES) + ' MiB';
