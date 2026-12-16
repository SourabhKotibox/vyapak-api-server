import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * Directory that contains package.json. Works for `tsx` (source under src/)
 * and for the esbuild bundle (dist/index.mjs), where import.meta.url is the
 * bundle and `../../uploads` would otherwise escape the project.
 */
export function getProjectRoot(): string {
  const starts = [moduleDir, process.cwd()];
  for (const start of starts) {
    let dir = start;
    for (let i = 0; i < 8; i++) {
      if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return process.cwd();
}

/** Absolute uploads directory served at /uploads. Override with UPLOADS_DIR. */
export function getUploadsRoot(): string {
  if (process.env.UPLOADS_DIR && process.env.UPLOADS_DIR.trim()) {
    return path.resolve(process.env.UPLOADS_DIR.trim());
  }
  return path.join(getProjectRoot(), 'uploads');
}

/**
 * Map a stored /uploads path or an absolute URL that contains /uploads/
 * onto a file inside the uploads directory. Rejects path traversal.
 * Remote URLs that do not point at /uploads return null.
 */
export function resolveUploadPath(urlPath: string | null | undefined): string | null {
  if (!urlPath || typeof urlPath !== 'string') return null;

  let rel = urlPath.trim();
  const uploadsIdx = rel.indexOf('/uploads/');
  if (uploadsIdx >= 0) {
    rel = rel.slice(uploadsIdx + '/uploads/'.length);
  } else if (rel.startsWith('uploads/')) {
    rel = rel.slice('uploads/'.length);
  } else if (/^https?:\/\//i.test(rel)) {
    return null;
  } else {
    rel = rel.replace(/^\/+/, '');
  }

  rel = rel.split('?')[0].split('#')[0];
  if (!rel || rel.includes('\0')) return null;

  const root = path.resolve(getUploadsRoot());
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  return full;
}
