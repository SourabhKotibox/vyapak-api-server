import { parseBoolean } from './planUpdate';

const OBJECT_ID = /^[a-fA-F0-9]{24}$/;
const QUALITIES = new Set(['144p', '240p', '360p', '480p', '720p', '1080p', '1440p', '2160p']);
const STATUSES = new Set(['published', 'draft', 'processing', 'moderation', 'rejected']);
const PLANS = new Set(['free', 'basic', 'standard', 'premium']);
const CONTENT_TYPES = new Set(['drama', 'movie', 'series']);
const CONTENT_KINDS = new Set(['movie', 'series']);

export function coerceBody(input: unknown): Record<string, any> {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      return {};
    } catch {
      return {};
    }
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return input as Record<string, any>;
}

export function objectIds(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [];
  const ids: string[] = [];
  for (const item of raw) {
    let candidate = '';
    if (typeof item === 'string') candidate = item.trim();
    else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      candidate = String(obj._id || obj.id || '').trim();
    }
    if (OBJECT_ID.test(candidate)) ids.push(candidate);
  }
  return ids;
}

function optionalString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const s = String(value).trim();
  return s ? s : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === 'string') return value.split(',').map((v) => v.trim()).filter(Boolean);
  return [];
}

function peopleList(
  value: unknown,
  idKey: 'actor' | 'director' | 'crewMember'
): Array<Record<string, string>> | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return [];
  const rows: Array<Record<string, string>> = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = objectIds(obj[idKey] ?? obj[`${idKey}Id`] ?? obj.id)[0];
    if (!id) continue;
    const row: Record<string, string> = { [idKey]: id };
    if (obj.character) row.character = String(obj.character);
    if (obj.role) row.role = String(obj.role);
    rows.push(row);
  }
  return rows;
}

function videoQualities(value: unknown): Array<{ quality: string; url: string; size: number }> | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return [];
  const rows = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const quality = String((item as any).quality || '');
    const url = optionalString((item as any).url || (item as any).filePath);
    if (!QUALITIES.has(quality) || !url) continue;
    rows.push({ quality, url, size: optionalNumber((item as any).size) || 0 });
  }
  return rows;
}

function subtitles(value: unknown): Array<{ language: string; filePath: string }> | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return [];
  const rows = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const language = objectIds((item as any).language)[0];
    const filePath = optionalString((item as any).filePath);
    if (!language || !filePath) continue;
    rows.push({ language, filePath });
  }
  return rows;
}

function assignIfPresent(target: Record<string, unknown>, key: string, value: unknown) {
  if (value !== undefined) target[key] = value;
}

const MEDIA_STRINGS = [
  'originalTitle',
  'description',
  'shortDescription',
  'thumbnail',
  'bannerImage',
  'posterImage',
  'trailerUrl',
  'rating',
  'producer',
  'studio',
  'country',
  'slug',
  'metaTitle',
  'metaDescription',
  'seoImage',
  'hlsUrl',
  'videoUrl',
  'rejectionReason',
] as const;

function applyCommonMedia(body: Record<string, any>, mode: 'create' | 'update'): Record<string, unknown> {
  const doc: Record<string, unknown> = {};
  if (body.title !== undefined) {
    const title = String(body.title).trim();
    if (title) doc.title = title;
    else if (mode === 'update') doc.title = '';
  }
  for (const key of MEDIA_STRINGS) {
    if (body[key] !== undefined) assignIfPresent(doc, key, optionalString(body[key]) ?? (mode === 'update' ? '' : undefined));
  }
  // On update, an explicit empty string should clear optional text. On create, omit empties.
  if (mode === 'create') {
    for (const key of Object.keys(doc)) {
      if (doc[key] === '') delete doc[key];
    }
  }

  if (body.genres !== undefined || mode === 'create') assignIfPresent(doc, 'genres', body.genres !== undefined || mode === 'create' ? objectIds(body.genres) : undefined);
  if (body.categories !== undefined) doc.categories = objectIds(body.categories);
  else if (mode === 'create' && body.categoryIds !== undefined) doc.categories = objectIds(body.categoryIds);
  if (body.languages !== undefined) doc.languages = objectIds(body.languages);
  if (body.subtitleLanguages !== undefined) doc.subtitleLanguages = objectIds(body.subtitleLanguages);
  if (body.audioLanguages !== undefined) doc.audioLanguages = objectIds(body.audioLanguages);

  if (body.year !== undefined) {
    const year = optionalNumber(body.year);
    if (year !== undefined) doc.year = Math.round(year);
  }
  if (body.ageRating !== undefined) {
    const age = optionalNumber(body.ageRating);
    if (age !== undefined) doc.ageRating = Math.max(0, Math.round(age));
  }
  if (body.duration !== undefined) {
    const duration = optionalNumber(body.duration);
    if (duration !== undefined) doc.duration = duration;
  }
  if (body.imdbRating !== undefined) {
    const rating = optionalNumber(body.imdbRating);
    if (rating !== undefined) doc.imdbRating = Math.max(0, Math.min(10, rating));
  }
  if (body.releaseDate !== undefined) {
    const raw = optionalString(body.releaseDate);
    if (!raw) {
      if (mode === 'update') doc.releaseDate = null;
    } else {
      const date = new Date(raw);
      if (!Number.isNaN(date.getTime())) doc.releaseDate = date;
    }
  }
  if (body.tags !== undefined) doc.tags = stringList(body.tags) || [];
  if (body.maturityContent !== undefined) doc.maturityContent = stringList(body.maturityContent) || [];
  if (body.sections !== undefined) {
    doc.sections = (stringList(body.sections) || []).filter((id) => OBJECT_ID.test(id));
  }
  if (body.status !== undefined && STATUSES.has(String(body.status))) doc.status = String(body.status);
  if (body.planRequired !== undefined && PLANS.has(String(body.planRequired))) doc.planRequired = String(body.planRequired);

  for (const key of ['featured', 'trending', 'isNewContent', 'isExclusive', 'downloadAllowed'] as const) {
    if (body[key] !== undefined) {
      const parsed = parseBoolean(body[key]);
      if (parsed !== undefined) doc[key] = parsed;
    }
  }

  const qualities = videoQualities(body.videoQualities);
  if (qualities !== undefined) doc.videoQualities = qualities;
  const subs = subtitles(body.subtitles);
  if (subs !== undefined) doc.subtitles = subs;

  const cast = peopleList(body.cast, 'actor');
  if (cast !== undefined) doc.cast = cast;
  const crew = peopleList(body.crew, 'director');
  if (crew !== undefined) doc.crew = crew;
  const crewMembers = peopleList(body.crewMembers, 'crewMember');
  if (crewMembers !== undefined) doc.crewMembers = crewMembers;

  return doc;
}

export function sanitizeMoviePayload(input: unknown, mode: 'create' | 'update' = 'create'): Record<string, unknown> {
  const body = coerceBody(input);
  const doc = applyCommonMedia(body, mode);
  delete doc.crewMembers;
  if (mode === 'create' && doc.genres === undefined) doc.genres = [];
  return doc;
}

export function sanitizeContentPayload(input: unknown, mode: 'create' | 'update' = 'create'): Record<string, unknown> {
  const body = coerceBody(input);
  const doc = applyCommonMedia(body, mode);
  if (body.type !== undefined && CONTENT_KINDS.has(String(body.type))) doc.type = String(body.type);
  else if (mode === 'create') doc.type = 'series';
  if (body.contentType !== undefined && CONTENT_TYPES.has(String(body.contentType))) doc.contentType = String(body.contentType);
  else if (mode === 'create') doc.contentType = 'drama';
  if (body.seasons !== undefined) {
    const seasons = optionalNumber(body.seasons);
    if (seasons !== undefined) doc.seasons = Math.max(0, Math.round(seasons));
  }
  if (typeof body.director === 'string') doc.director = body.director;
  return doc;
}

export function sanitizeEpisodePayload(input: unknown): Record<string, unknown> {
  const body = coerceBody(input);
  const doc: Record<string, unknown> = {};
  const contentId = objectIds(body.contentId)[0];
  if (contentId) doc.contentId = contentId;
  if (body.title !== undefined) doc.title = String(body.title).trim();
  if (body.description !== undefined) doc.description = String(body.description ?? '');
  for (const key of ['thumbnail', 'trailerUrl', 'hlsUrl', 'sourceVideoUrl', 'videoUploadType'] as const) {
    if (body[key] !== undefined) doc[key] = body[key] == null ? '' : String(body[key]);
  }
  if (body.season !== undefined) {
    const n = optionalNumber(body.season);
    if (n !== undefined) doc.season = Math.max(1, Math.round(n));
  }
  if (body.episode !== undefined) {
    const n = optionalNumber(body.episode);
    if (n !== undefined) doc.episode = Math.max(1, Math.round(n));
  }
  if (body.duration !== undefined) {
    const n = optionalNumber(body.duration);
    if (n !== undefined) doc.duration = n;
  }
  if (body.coinsRequired !== undefined) {
    const n = optionalNumber(body.coinsRequired);
    if (n !== undefined) doc.coinsRequired = Math.max(0, Math.round(n));
  }
  if (body.isFree !== undefined) {
    const parsed = parseBoolean(body.isFree);
    if (parsed !== undefined) doc.isFree = parsed;
  }
  if (body.isLocked !== undefined) {
    const parsed = parseBoolean(body.isLocked);
    if (parsed !== undefined) doc.isLocked = parsed;
  }
  if (body.downloadAllowed !== undefined) {
    const parsed = parseBoolean(body.downloadAllowed);
    if (parsed !== undefined) doc.downloadAllowed = parsed;
  }
  if (body.airDate !== undefined) {
    const raw = optionalString(body.airDate);
    if (raw) {
      const date = new Date(raw);
      if (!Number.isNaN(date.getTime())) doc.airDate = date;
    }
  }
  if (body.subtitleLanguages !== undefined) doc.subtitleLanguages = objectIds(body.subtitleLanguages);
  if (body.audioLanguages !== undefined) doc.audioLanguages = objectIds(body.audioLanguages);
  const subs = subtitles(body.subtitles);
  if (subs !== undefined) doc.subtitles = subs;
  const qualities = videoQualities(body.videoQualities);
  if (qualities !== undefined) doc.videoQualities = qualities;
  if (body.sourceStartSeconds !== undefined) {
    const n = optionalNumber(body.sourceStartSeconds);
    if (n !== undefined) doc.sourceStartSeconds = n;
  }
  if (body.sourceEndSeconds !== undefined) {
    const n = optionalNumber(body.sourceEndSeconds);
    if (n !== undefined) doc.sourceEndSeconds = n;
  }
  return doc;
}

/** show-form posts multipart text fields, not a content document. */
export function contentFromShowFields(fields: Record<string, string>): Record<string, unknown> {
  return sanitizeContentPayload(
    {
      title: fields.title,
      shortDescription: fields.subtitle || fields.shortDescription,
      description: fields.description,
      type: fields.type || 'series',
      contentType: fields.contentType || 'drama',
      thumbnail: fields.thumbnail,
      bannerImage: fields.bannerImage || fields.thumbnail,
      posterImage: fields.posterImage,
      trailerUrl: fields.trailerUrl,
      genres: fields.genres,
      languages: fields.languages,
      categories: fields.categoryIds || fields.categories,
      status: fields.status || 'draft',
      planRequired: fields.planRequired || 'free',
      featured: fields.featured,
      downloadAllowed: fields.downloadAllowed,
    },
    'create'
  );
}
