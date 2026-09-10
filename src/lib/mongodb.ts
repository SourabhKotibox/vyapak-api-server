import mongoose from 'mongoose';
import { logger } from './logger';

let isMongoConnected = false;

export async function connectMongoDB(): Promise<boolean> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    logger.warn('MONGODB_URI not set — using in-memory mock data');
    return false;
  }
  // Allow localhost for dev testing
  if (uri.includes('localhost') || uri.includes('127.0.0.1')) {
    logger.info('MONGODB_URI points to localhost, attempting connection...');
  }
  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 30000,
      connectTimeoutMS: 30000,
    });
    isMongoConnected = true;
    logger.info({ dbName: mongoose.connection.name }, 'MongoDB Atlas connected');
    await migrateUserDownloadIndexes();
    await migrateUserWishlistIndexes();

    mongoose.connection.on('error', (err: unknown) => {
      logger.error({ err }, 'MongoDB connection error');
    });
    mongoose.connection.on('connected', () => {
      isMongoConnected = true;
      logger.info('MongoDB connection established');
    });
    mongoose.connection.on('reconnected', () => {
      isMongoConnected = true;
      logger.info('MongoDB connection re-established');
    });
    mongoose.connection.on('disconnected', () => {
      isMongoConnected = false;
      logger.warn('MongoDB disconnected — queries will buffer or fail');
    });
    return true;
  } catch (err) {
    logger.warn({ err }, 'MongoDB connection failed');
    return false;
  }
}

async function migrateUserDownloadIndexes(): Promise<void> {
  const collection = mongoose.connection.collection('userdownloads');
  const indexes = await collection.indexes();
  const legacyIndex = indexes.find((index) =>
    index.unique &&
    JSON.stringify(index.key) === JSON.stringify({ userId: 1, contentId: 1, episodeId: 1 })
  );

  if (legacyIndex?.name) {
    await collection.dropIndex(legacyIndex.name);
    logger.info({ index: legacyIndex.name }, 'Removed legacy user download index');
  }

  const profileIndexName = 'userId_1_contentId_1_episodeId_1_profileId_1';
  if (!indexes.some((index) => index.name === profileIndexName)) {
    await collection.createIndex(
      { userId: 1, contentId: 1, episodeId: 1, profileId: 1 },
      { unique: true, name: profileIndexName }
    );
    logger.info({ index: profileIndexName }, 'Created profile-aware user download index');
  }
}

async function migrateUserWishlistIndexes(): Promise<void> {
  const collection = mongoose.connection.collection('userwishlists');
  const indexes = await collection.indexes();
  const legacyIndex = indexes.find((index) =>
    index.unique &&
    JSON.stringify(index.key) === JSON.stringify({ userId: 1, contentId: 1 })
  );

  if (legacyIndex?.name) {
    await collection.dropIndex(legacyIndex.name);
    logger.info({ index: legacyIndex.name }, 'Removed legacy user wishlist index');
  }

  const profileIndexName = 'userId_1_contentId_1_profileId_1';
  if (!indexes.some((index) => index.name === profileIndexName)) {
    await collection.createIndex(
      { userId: 1, contentId: 1, profileId: 1 },
      { unique: true, name: profileIndexName }
    );
    logger.info({ index: profileIndexName }, 'Created profile-aware user wishlist index');
  }
}

export function getIsMongoConnected(): boolean {
  return isMongoConnected;
}
