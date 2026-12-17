export interface EpisodeVideoPlan {
  queueProcessing: boolean;
  sourcePath?: string;
}

const isHttp = (value: string) => /^https?:\/\//i.test(value);

/**
 * The admin stores a locally uploaded episode file on `hlsUrl` and sends
 * `videoUploadType: "local"`. Processing reads `sourceVideoUrl`, so the raw
 * file has to be copied there without dropping the path the edit form reads back.
 */
export function applyEpisodeVideoFields(body: Record<string, any>): EpisodeVideoPlan {
  const uploadType = body.videoUploadType;
  const hlsUrl = typeof body.hlsUrl === 'string' ? body.hlsUrl.trim() : '';
  const sourceVideoUrl = typeof body.sourceVideoUrl === 'string' ? body.sourceVideoUrl.trim() : '';

  if (uploadType === 'hls') {
    body.hlsUrl = hlsUrl || sourceVideoUrl;
    body.sourceVideoUrl = '';
    body.processingStatus = 'ready';
    return { queueProcessing: false };
  }

  if (uploadType === 'url') {
    body.sourceVideoUrl = sourceVideoUrl || hlsUrl;
    body.hlsUrl = '';
    const remote = body.sourceVideoUrl;
    const localRaw = remote && !isHttp(remote) && !remote.endsWith('.m3u8');
    if (localRaw) {
      body.processingStatus = 'queued';
      return { queueProcessing: true, sourcePath: remote };
    }
    body.processingStatus = 'ready';
    return { queueProcessing: false };
  }

  if (uploadType === 'local') {
    const localPath = hlsUrl || sourceVideoUrl;
    if (localPath && !isHttp(localPath) && !localPath.endsWith('.m3u8')) {
      body.sourceVideoUrl = localPath;
      body.hlsUrl = localPath;
      body.processingStatus = 'queued';
      return { queueProcessing: true, sourcePath: localPath };
    }
    if (localPath && localPath.endsWith('.m3u8')) {
      body.hlsUrl = localPath;
      body.sourceVideoUrl = '';
      body.processingStatus = 'ready';
      return { queueProcessing: false };
    }
  }

  const candidate = sourceVideoUrl || hlsUrl;
  if (candidate && !isHttp(candidate) && !candidate.endsWith('.m3u8')) {
    body.sourceVideoUrl = candidate;
    body.processingStatus = 'queued';
    return { queueProcessing: true, sourcePath: candidate };
  }

  return { queueProcessing: false };
}

export function movieNeedsTranscode(hlsUrl: unknown): boolean {
  if (typeof hlsUrl !== 'string' || !hlsUrl.trim()) return false;
  if (/^https?:\/\//i.test(hlsUrl)) return false;
  return !hlsUrl.endsWith('.m3u8');
}
