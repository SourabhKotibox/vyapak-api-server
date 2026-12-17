import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { pipeline } from 'stream/promises';
import type { FastifyRequest } from 'fastify';
import { MediaFileModel } from '../models/MediaFile';
import { MediaFolderModel } from '../models/MediaFolder';
import { Types } from 'mongoose';
import { transcodeToHls } from './hlsTranscoder';
import { logger } from './logger';
import { isS3Configured, uploadToS3, deleteFromS3 } from './s3';
import { isDOConfigured, uploadToDO } from './digitalocean';
import { getUploadsRoot, resolveUploadPath } from './paths';

export const UPLOAD_TYPES = {
  IMAGE: {
    name: 'image',
    allowedExts: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp'],
    defaultDir: ''
  },
  VIDEO: {
    name: 'video',
    allowedExts: ['.mp4', '.webm', '.mov', '.avi', '.mkv', '.flv', '.m4v'],
    defaultDir: 'videos'
  },
  DOCUMENT: {
    name: 'document',
    allowedExts: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt'],
    defaultDir: 'documents'
  },
  CATEGORY_THUMBNAIL: {
    name: 'category-thumbnail',
    allowedExts: ['.jpg', '.jpeg', '.png', '.webp'],
    defaultDir: 'categories'
  },
  CATEGORY_BANNER: {
    name: 'category-banner',
    allowedExts: ['.jpg', '.jpeg', '.png', '.webp'],
    defaultDir: 'categories'
  },
  CATEGORY_ICON: {
    name: 'category-icon',
    allowedExts: ['.jpg', '.jpeg', '.png', '.webp', '.svg'],
    defaultDir: 'categories'
  },
  GENRE: {
    name: 'genre',
    allowedExts: ['.jpg', '.jpeg', '.png', '.webp'],
    defaultDir: 'genres'
  },
  ACTOR: {
    name: 'actor',
    allowedExts: ['.jpg', '.jpeg', '.png', '.webp'],
    defaultDir: 'actors'
  },
  DIRECTOR: {
    name: 'director',
    allowedExts: ['.jpg', '.jpeg', '.png', '.webp'],
    defaultDir: 'directors'
  },
  LANGUAGE: {
    name: 'language',
    allowedExts: ['.jpg', '.jpeg', '.png', '.webp', '.svg'],
    defaultDir: 'languages'
  },
  MEDIA_LIBRARY: {
    name: 'media-library',
    allowedExts: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '.mp4', '.webm', '.mov', '.mkv', '.avi', '.flv', '.m4v', '.srt', '.vtt', '.ass'],
    defaultDir: 'media'
  },
  BANNER: {
    name: 'banner',
    allowedExts: ['.jpg', '.jpeg', '.png', '.webp'],
    defaultDir: 'banners'
  },
  PROMOTION: {
    name: 'promotion',
    allowedExts: ['.jpg', '.jpeg', '.png', '.webp'],
    defaultDir: 'promotions'
  }
} as const;

export type UploadType = keyof typeof UPLOAD_TYPES;

export interface UploadedFileInfo {
  originalName: string;
  fileName: string;
  filePath: string;
  url: string;
  fileSize: number;
  mimeType: string;
  uploadType: UploadType;
  storageType?: 'local' | 's3' | 'digitalocean';
  s3Key?: string;
}

export const ensureUploadDir = (dirPath: string) => {
  const fullPath = path.join(getUploadsRoot(), dirPath);
  if (!fs.existsSync(fullPath)) {
    fs.mkdirSync(fullPath, { recursive: true });
  }
  return fullPath;
};

export const generateUniqueFileName = (originalName: string): string => {
  const timestamp = Date.now();
  const randomString = Math.random().toString(36).substring(2, 10);
  const ext = path.extname(originalName).toLowerCase();
  const baseName = path.basename(originalName, ext)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `${timestamp}-${randomString}${baseName ? `-${baseName}` : ''}${ext}`;
};

export const validateFileType = (fileName: string, uploadType: UploadType): boolean => {
  const typeConfig = UPLOAD_TYPES[uploadType];
  const ext = path.extname(fileName).toLowerCase();
  return (typeConfig.allowedExts as readonly string[]).includes(ext);
};

// Helper to check if a file is a video based on file extension or mimetype
const isVideoFile = (fileName: string, mimeType: string): boolean => {
  const videoExtensions = ['.mp4', '.webm', '.mov', '.avi', '.mkv', '.flv', '.m4v', '.mpeg', '.mpg'];
  const ext = path.extname(fileName).toLowerCase();
  return videoExtensions.includes(ext) || mimeType.startsWith('video/');
};

export const saveFileFromPart = async (
  part: any,
  request: FastifyRequest,
  uploadType: UploadType,
  customDir?: string,
  options?: {
    trackInMediaLibrary?: boolean;
    source?: string;
    sourceId?: string;
    folderId?: string;
    contentName?: string;
    contentType?: string;
  }
): Promise<UploadedFileInfo> => {
  const typeConfig = UPLOAD_TYPES[uploadType];
  const targetDir = customDir || typeConfig.defaultDir;

  if (!part.filename || !validateFileType(part.filename, uploadType)) {
    part.file?.resume();
    throw new Error(
      `Invalid file type for ${typeConfig.name}. Allowed types: ${typeConfig.allowedExts.join(', ')}`
    );
  }

  // Auto-resolve folder ID if not provided
  let resolvedFolderId = options?.folderId;
  if (!resolvedFolderId && typeConfig.defaultDir) {
    try {
      const folderMatch = await MediaFolderModel.findOne({ name: { $regex: new RegExp(`^${typeConfig.defaultDir}$`, 'i') } });
      if (folderMatch) {
        resolvedFolderId = folderMatch._id.toString();
      }
    } catch (error) {
      console.error('Error resolving folder ID:', error);
    }
  }

  const fileName = generateUniqueFileName(part.filename);
  ensureUploadDir(targetDir);
  const relativeFilePath = path.join(targetDir, fileName);
  const fullFilePath = path.join(getUploadsRoot(), relativeFilePath);

  if (!part.file) {
    throw new Error('Upload did not include a file stream');
  }

  await pipeline(part.file, fs.createWriteStream(fullFilePath));

  try {
      const stats = fs.statSync(fullFilePath);
      if (!stats.size) {
        fs.unlinkSync(fullFilePath);
        throw new Error('Uploaded file is empty');
      }

      const computeFileHash = (filePath: string): Promise<string> => {
        return new Promise((res, rej) => {
          const h = crypto.createHash('sha256');
          const stream = fs.createReadStream(filePath);
          stream.on('data', (chunk) => h.update(chunk));
          stream.on('end', () => res(h.digest('hex')));
          stream.on('error', (err) => rej(err));
        });
      };

      const contentHash = await computeFileHash(fullFilePath).catch(() => '');

      const duplicateClauses: Record<string, unknown>[] = [];
      if (contentHash) duplicateClauses.push({ contentHash });
      if (part.filename && stats.size) duplicateClauses.push({ name: part.filename, fileSize: stats.size });

      let existingFile = duplicateClauses.length
        ? await MediaFileModel.findOne({ $or: duplicateClauses })
        : null;

      if (existingFile) {
        const storedPath = existingFile.filePath || '';
        const pointsAtUploads = storedPath.includes('/uploads/') || storedPath.startsWith('uploads/');
        if (pointsAtUploads || existingFile.storageType === 'local' || !existingFile.storageType) {
          const local = resolveUploadPath(storedPath || existingFile.url);
          if (!local || !fs.existsSync(local)) existingFile = null;
        }
      }

      if (existingFile) {
        fs.unlinkSync(fullFilePath);

        let needsUpdate = false;
        if (!existingFile.contentHash && contentHash) {
          existingFile.contentHash = contentHash;
          needsUpdate = true;
        }
        if (options?.contentName && !existingFile.contentName) {
          existingFile.contentName = options.contentName;
          needsUpdate = true;
        }
        if (options?.contentType && !existingFile.contentType) {
          existingFile.contentType = options.contentType;
          needsUpdate = true;
        }
        if (needsUpdate) {
          await existingFile.save().catch(err => console.error("Error updating existing local file metadata:", err));
        }

        return {
          originalName: existingFile.name,
          fileName: path.basename(existingFile.filePath || existingFile.url),
          filePath: existingFile.filePath || existingFile.url,
          url: existingFile.url,
          fileSize: existingFile.fileSize,
          mimeType: existingFile.fileType,
          uploadType,
          storageType: existingFile.storageType as 'local' | 's3' | 'digitalocean',
          s3Key: existingFile.s3Key,
        };
      }

      const protocol = request.protocol;
      const host = request.headers.host;
      const baseUrl = `${protocol}://${host}`;

      const fileInfo: UploadedFileInfo = {
        originalName: part.filename,
        fileName,
        filePath: `/uploads/${relativeFilePath.replace(/\\/g, '/')}`,
        url: `${baseUrl}/uploads/${relativeFilePath.replace(/\\/g, '/')}`,
        fileSize: stats.size,
        mimeType: part.mimetype || 'application/octet-stream',
        uploadType,
        storageType: 'local'
      };

      const isVideo = isVideoFile(part.filename, part.mimetype || '');
      const s3Active = await isS3Configured();
      const doActive = await isDOConfigured();

      if ((s3Active || doActive) && !isVideo) {
        try {
          const s3Key = relativeFilePath.replace(/\\/g, '/');
          const fileBuffer = fs.readFileSync(fullFilePath);
          if (doActive) {
            await uploadToDO(s3Key, fileBuffer, fileInfo.mimeType);
          } else {
            await uploadToS3(s3Key, fileBuffer, fileInfo.mimeType);
          }
          // The served copy stays on disk. `filePath` is what the admin saves.
          fileInfo.s3Key = s3Key;
        } catch (err) {
          logger.error({ err, fileName: part.filename }, 'Failed to upload non-video file to Cloud Storage. Falling back to local storage.');
        }
      }

      if (options?.trackInMediaLibrary !== false) {
        try {
          const mediaFile = await MediaFileModel.create({
            name: part.filename,
            url: fileInfo.url,
            filePath: fileInfo.filePath,
            fileSize: stats.size,
            fileType: fileInfo.mimeType,
            folder: resolvedFolderId ? new Types.ObjectId(resolvedFolderId) : undefined,
            source: options?.source || uploadType.toLowerCase(),
            sourceId: options?.sourceId ? new Types.ObjectId(options.sourceId) : undefined,
            contentHash,
            contentName: options?.contentName,
            contentType: options?.contentType,
            storageType: fileInfo.storageType,
            s3Key: fileInfo.s3Key
          });

          if (isVideo) {
            transcodeToHls(mediaFile._id.toString(), fullFilePath, baseUrl).catch(err => {
              logger.error({ err, mediaFileId: mediaFile._id }, 'Failed to transcode video to HLS (local)');
            });
          }
        } catch (error) {
          console.error('Failed to track file in media library:', error);
        }
      }

      return fileInfo;
  } catch (error) {
    if (fs.existsSync(fullFilePath)) {
      fs.unlinkSync(fullFilePath);
    }
    throw error;
  }
};

export const deleteUploadedFile = async (
  relativeFilePath: string,
  storageType?: 'local' | 's3' | 'digitalocean'
) => {
  if (!relativeFilePath) return;

  const fullPath = resolveUploadPath(relativeFilePath);
  if (fullPath && fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }

  if (storageType === 's3' || storageType === 'digitalocean') {
    const key = relativeFilePath.replace(/^https?:\/\/[^/]+\//, '').replace(/^\/+/, '');
    try {
      if (storageType === 'digitalocean') {
        const { deleteFromDO } = await import('./digitalocean');
        await deleteFromDO(key);
      } else {
        await deleteFromS3(key);
      }
    } catch (err) {
      logger.warn({ err, key }, 'Failed to delete remote upload');
    }
  }
};

export const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

export default {
  UPLOAD_TYPES,
  ensureUploadDir,
  generateUniqueFileName,
  validateFileType,
  saveFileFromPart,
  deleteUploadedFile,
  formatFileSize
};
