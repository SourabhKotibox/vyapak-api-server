import { S3Client, PutObjectCommand, DeleteObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import fs from 'fs';
import path from 'path';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { logger } from './logger';
import { SettingsModel } from '../models/Settings';

// Helper function to get settings from database
export async function getDOSettings() {
  const settings = await SettingsModel.findOne();
  
  // If explicitly provided via .env, we force the driver to 'digitalocean'
  const hasEnvCredentials = !!(process.env.DO_SPACES_KEY && process.env.DO_SPACES_SECRET && process.env.DO_SPACES_BUCKET && process.env.DO_SPACES_ENDPOINT);
  
  return {
    accessKeyId: process.env.DO_SPACES_KEY || settings?.digitalOceanAccessKey || '',
    secretAccessKey: process.env.DO_SPACES_SECRET || settings?.digitalOceanSecretKey || '',
    region: process.env.DO_SPACES_REGION || settings?.digitalOceanRegion || 'nyc3',
    endpoint: process.env.DO_SPACES_ENDPOINT || settings?.digitalOceanEndpoint || '',
    bucket: process.env.DO_SPACES_BUCKET || settings?.digitalOceanSpace || '',
    storageDriver: hasEnvCredentials ? 'digitalocean' : (settings?.storageDriver || 'local')
  };
}

// Create S3 client dynamically based on settings
export async function getDOClient() {
  const settings = await getDOSettings();
  return new S3Client({
    region: settings.region,
    endpoint: settings.endpoint,
    credentials: {
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
    }
  });
}

export interface PresignedUrlResult {
  uploadUrl: string;
  publicUrl: string;
  key: string;
}

export async function uploadToDO(
  key: string,
  body: Buffer | Uint8Array | string | ReadableStream | Blob,
  contentType: string
): Promise<string> {
  const settings = await getDOSettings();
  
  if (!settings.accessKeyId || !settings.secretAccessKey || settings.storageDriver !== 'digitalocean') {
    logger.warn('DigitalOcean credentials not found or DO not selected, skipping upload');
    throw new Error('DigitalOcean credentials not configured');
  }

  try {
    const doClient = await getDOClient();
    const command = new PutObjectCommand({
      Bucket: settings.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      ACL: 'public-read', // Commonly needed for DO Spaces to make files public
    });

    await doClient.send(command);
    
    // DO spaces URL usually looks like: https://[bucket].[region].digitaloceanspaces.com/[key]
    // We can infer it from the endpoint
    const endpointHost = settings.endpoint.replace(/^https?:\/\//, '');
    const publicUrl = `https://${settings.bucket}.${endpointHost}/${key}`;
    return publicUrl;
  } catch (error) {
    logger.error(error, 'Error uploading to DigitalOcean');
    throw error;
  }
}

export async function deleteFromDO(key: string): Promise<void> {
  const settings = await getDOSettings();
  
  if (!settings.accessKeyId || !settings.secretAccessKey || settings.storageDriver !== 'digitalocean') {
    logger.warn('DigitalOcean credentials not found or DO not selected, skipping delete');
    return;
  }

  try {
    const doClient = await getDOClient();
    const command = new DeleteObjectCommand({
      Bucket: settings.bucket,
      Key: key,
    });

    await doClient.send(command);
  } catch (error) {
    logger.error(error, 'Error deleting from DigitalOcean');
    throw error;
  }
}

export async function isDOConfigured(): Promise<boolean> {
  const settings = await getDOSettings();
  return !!(settings.accessKeyId && settings.secretAccessKey && settings.bucket && settings.endpoint && settings.storageDriver === 'digitalocean');
}

export async function getDOPublicUrl(key: string): Promise<string> {
  const settings = await getDOSettings();
  if (key.startsWith('http://') || key.startsWith('https://')) return key;
  
  // Normalize key by stripping leading slash or uploads/ prefix if present
  let cleanKey = key;
  if (cleanKey.startsWith('/')) cleanKey = cleanKey.slice(1);
  if (cleanKey.startsWith('uploads/')) cleanKey = cleanKey.replace('uploads/', '');
  if (cleanKey.startsWith('/uploads/')) cleanKey = cleanKey.replace('/uploads/', '');

  const endpointHost = settings.endpoint.replace(/^https?:\/\//, '');
  return `https://${settings.bucket}.${endpointHost}/${cleanKey}`;
}

/**
 * Returns the base public URL for the DO bucket (no trailing slash).
 * Used to prefix HLS master.m3u8 and individual playlist URLs.
 */
export async function getDOHlsPublicBaseUrl(): Promise<string> {
  const settings = await getDOSettings();
  const endpointHost = settings.endpoint.replace(/^https?:\/\//, '');
  return `https://${settings.bucket}.${endpointHost}`;
}

/**
 * Recursively uploads an entire local HLS output folder to DO Spaces.
 * Preserves the relative directory structure under the given prefix.
 *
 * @param localFolderPath   Absolute path to the local HLS output folder.
 * @param doPrefix          DO key prefix, e.g. "hls/movies/abc123".
 * @returns                 Number of files uploaded.
 */
export async function uploadHlsFolderToDO(localFolderPath: string, doPrefix: string): Promise<number> {
  const settings = await getDOSettings();
  if (!settings.accessKeyId || !settings.secretAccessKey || settings.storageDriver !== 'digitalocean') {
    throw new Error('DigitalOcean is not configured — cannot upload HLS folder');
  }

  const doClient = await getDOClient();
  let uploadCount = 0;

  const getContentType = (filePath: string): string => {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.m3u8') return 'application/x-mpegURL';
    if (ext === '.ts')   return 'video/MP2T';
    return 'application/octet-stream';
  };

  const uploadDir = async (dirPath: string, keyPrefix: string) => {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    const promises = entries.map(async (entry) => {
      const fullPath = path.join(dirPath, entry.name);
      const s3Key   = `${keyPrefix}/${entry.name}`;
      if (entry.isDirectory()) {
        await uploadDir(fullPath, s3Key);
      } else if (entry.isFile()) {
        const body        = fs.readFileSync(fullPath);
        const contentType = getContentType(entry.name);
        const ext         = path.extname(entry.name).toLowerCase();
        await doClient.send(
          new PutObjectCommand({
            Bucket:      settings.bucket,
            Key:         s3Key,
            Body:        body,
            ContentType: contentType,
            ACL:         'public-read',
            // Ensure .m3u8 files are not cached aggressively by CDN/browser
            CacheControl: ext === '.m3u8' ? 'no-cache' : 'max-age=31536000',
          })
        );
        uploadCount++;
        logger.debug(`Uploaded HLS file to DO: ${s3Key}`);
      }
    });
    await Promise.all(promises);
  };

  await uploadDir(localFolderPath, doPrefix);
  logger.info({ doPrefix, uploadCount }, 'HLS folder uploaded to DigitalOcean');
  return uploadCount;
}
