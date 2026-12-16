import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import { buildSubscriptionPlanUpdate } from './planUpdate';
import { applyEpisodeVideoFields, movieNeedsTranscode } from './episodeVideo';
import { contentFromShowFields, sanitizeContentPayload, sanitizeEpisodePayload, sanitizeMoviePayload } from './contentPayload';
import { getUploadsRoot, resolveUploadPath } from './paths';

test('plan update persists an inactive status sent as a boolean or the string "false"', () => {
  const existing = { name: 'Gold', price: 100, discount: 0 };
  const asBool = buildSubscriptionPlanUpdate({ status: false, price: 80, discount: 25 }, existing);
  assert.equal(asBool.error, undefined);
  assert.equal(asBool.updateData.status, false);
  assert.equal(asBool.updateData.totalPrice, 60);

  const asString = buildSubscriptionPlanUpdate({ status: 'false' }, existing);
  assert.equal(asString.updateData.status, false);

  const inactiveWord = buildSubscriptionPlanUpdate({ status: 'inactive' }, existing);
  assert.equal(inactiveWord.updateData.status, false);
});

test('plan update keeps the Free plan active and rejects a missing body', () => {
  const free = buildSubscriptionPlanUpdate({ status: false, price: 0 }, { name: 'Free', price: 0, discount: 0 });
  assert.equal(free.updateData.status, true);
  assert.equal(free.updateData.totalPrice, 0);

  const missing = buildSubscriptionPlanUpdate(undefined, { name: 'Gold', price: 1, discount: 0 });
  assert.equal(missing.error, 'Request body is required');
});

test('local episode uploads keep the file path and queue transcoding', () => {
  const body: Record<string, any> = {
    videoUploadType: 'local',
    hlsUrl: '/uploads/media/abc/episode.mp4',
    sourceVideoUrl: '',
  };
  const plan = applyEpisodeVideoFields(body);
  assert.equal(plan.queueProcessing, true);
  assert.equal(plan.sourcePath, '/uploads/media/abc/episode.mp4');
  assert.equal(body.sourceVideoUrl, '/uploads/media/abc/episode.mp4');
  assert.equal(body.hlsUrl, '/uploads/media/abc/episode.mp4');
  assert.equal(body.processingStatus, 'queued');
});

test('episode updates that do not mention video do not mark the episode ready', () => {
  const body: Record<string, any> = { title: 'Renamed' };
  const plan = applyEpisodeVideoFields(body);
  assert.equal(plan.queueProcessing, false);
  assert.equal(body.processingStatus, undefined);
});

test('movie and show payloads drop invalid ids and client-only flags', () => {
  const movie = sanitizeMoviePayload({
    title: '  Test Movie  ',
    isFree: true,
    isLocked: false,
    genres: ['not-an-id', '507f1f77bcf86cd799439011'],
    hlsUrl: '/uploads/media/movie.mp4',
    videoQualities: [{ quality: '4k', url: 'nope' }, { quality: '720p', filePath: '/uploads/media/720.m3u8' }],
  });
  assert.equal(movie.title, 'Test Movie');
  assert.equal('isFree' in movie, false);
  assert.deepEqual(movie.genres, ['507f1f77bcf86cd799439011']);
  assert.equal(movieNeedsTranscode(movie.hlsUrl), true);
  assert.deepEqual(movie.videoQualities, [{ quality: '720p', url: '/uploads/media/720.m3u8', size: 0 }]);

  const show = sanitizeContentPayload({
    title: 'Show',
    type: 'series',
    contentType: 'series',
    genres: 'Action, Drama',
    languages: '507f1f77bcf86cd799439012',
  });
  assert.equal(show.type, 'series');
  assert.equal(show.contentType, 'series');
  assert.deepEqual(show.genres, []);
  assert.deepEqual(show.languages, ['507f1f77bcf86cd799439012']);
});

test('multipart show fields become a series document and ignore genre names', () => {
  const doc = contentFromShowFields({
    title: 'Night Shift',
    subtitle: 'A short',
    description: 'Desc',
    genres: 'Action, Drama',
    languages: 'English',
    categoryIds: '507f1f77bcf86cd799439013,nope',
    thumbnail: '/uploads/media/poster.jpg',
  });
  assert.equal(doc.title, 'Night Shift');
  assert.equal(doc.shortDescription, 'A short');
  assert.equal(doc.type, 'series');
  assert.equal(doc.thumbnail, '/uploads/media/poster.jpg');
  assert.deepEqual(doc.categories, ['507f1f77bcf86cd799439013']);
  assert.deepEqual(doc.genres, []);
});

test('episode payload requires a real content id and keeps the local video path', () => {
  const episode = sanitizeEpisodePayload({
    contentId: '507f1f77bcf86cd799439011',
    title: 'Pilot',
    season: '2',
    episode: '3',
    videoUploadType: 'local',
    hlsUrl: '/uploads/videos/pilot.mp4',
    isLocked: 'false',
  });
  assert.equal(episode.contentId, '507f1f77bcf86cd799439011');
  assert.equal(episode.season, 2);
  assert.equal(episode.episode, 3);
  assert.equal(episode.isLocked, false);
  assert.equal(episode.hlsUrl, '/uploads/videos/pilot.mp4');
});

test('upload paths stay inside the uploads directory', () => {
  const previous = process.env.UPLOADS_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyapak-uploads-'));
  process.env.UPLOADS_DIR = dir;
  try {
    assert.equal(getUploadsRoot(), dir);
    const resolved = resolveUploadPath('/uploads/media/folder/poster.jpg');
    assert.equal(resolved, path.join(dir, 'media', 'folder', 'poster.jpg'));
    const fromAbsolute = resolveUploadPath('https://ott.example/uploads/videos/a.mp4?token=1');
    assert.equal(fromAbsolute, path.join(dir, 'videos', 'a.mp4'));
    assert.equal(resolveUploadPath('/uploads/../../etc/passwd'), null);
    assert.equal(resolveUploadPath('https://cdn.example/file.mp4'), null);
  } finally {
    if (previous === undefined) delete process.env.UPLOADS_DIR;
    else process.env.UPLOADS_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
