import { randomUUID } from 'crypto';
import fs from 'fs';
import { promises as fsp } from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { File, Storage } from '@google-cloud/storage';

import {
  canAccessObject,
  getObjectAclPolicy,
  ObjectAclPolicy,
  ObjectPermission,
  setObjectAclPolicy,
} from './objectAcl';

const REPLIT_SIDECAR_ENDPOINT = 'http://127.0.0.1:1106';

export const objectStorageClient = new Storage({
  credentials: {
    audience: 'replit',
    subject_token_type: 'access_token',
    token_url: `${REPLIT_SIDECAR_ENDPOINT}/token`,
    type: 'external_account',
    credential_source: {
      url: `${REPLIT_SIDECAR_ENDPOINT}/credential`,
      format: {
        type: 'json',
        subject_token_field_name: 'access_token',
      },
    },
    universe_domain: 'googleapis.com',
  },
  projectId: '',
});

export class ObjectNotFoundError extends Error {
  constructor() {
    super('Object not found');
    this.name = 'ObjectNotFoundError';
    Object.setPrototypeOf(this, ObjectNotFoundError.prototype);
  }
}

const LOCAL_CONTENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const SAVED_MARKER_FILENAME = 'saved.marker';

export type ParsedByteRange =
  | { kind: 'range'; start: number; end: number }
  | { kind: 'unsatisfiable' };

export function parseByteRange(
  rangeHeader: string | undefined,
  totalSize: number,
): ParsedByteRange | null {
  if (typeof rangeHeader !== 'string' || !Number.isFinite(totalSize) || totalSize <= 0) {
    return null;
  }
  const rangeMatch = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!rangeMatch || (!rangeMatch[1] && !rangeMatch[2])) {
    return null;
  }

  let start = rangeMatch[1] ? parseInt(rangeMatch[1], 10) : 0;
  let end = rangeMatch[2] ? parseInt(rangeMatch[2], 10) : totalSize - 1;
  if (!rangeMatch[1] && rangeMatch[2]) {
    // Suffix byte range: bytes=-N
    const suffixLen = parseInt(rangeMatch[2], 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
      return { kind: 'unsatisfiable' };
    }
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  }

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    start >= totalSize ||
    end < start
  ) {
    return { kind: 'unsatisfiable' };
  }

  return { kind: 'range', start, end: Math.min(end, totalSize - 1) };
}

function inferContentTypeFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return LOCAL_CONTENT_TYPES[ext] || 'application/octet-stream';
}

function resolveDefaultLocalStorageDir(): string {
  const explicit = (process.env.LOCAL_OBJECT_STORAGE_DIR || '').trim();
  if (explicit) return path.resolve(explicit);

  // Walk upward from cwd to locate monorepo root (.readwell-desktop/object-storage)
  let current = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(current, 'pnpm-workspace.yaml'))) {
      return path.join(current, '.readwell-desktop', 'object-storage');
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.join(process.cwd(), '.readwell-desktop', 'object-storage');
}

function normalizeRelativeEntityPath(entityPath: string): string {
  const cleaned = entityPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) {
    throw new ObjectNotFoundError();
  }
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s === '.' || s === '..')) {
    throw new ObjectNotFoundError();
  }
  return segments.join('/');
}

function resolveContainedLocalPath(baseDir: string, relativePath: string): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relativePath);
  const prefix = normalizedBase.endsWith(path.sep)
    ? normalizedBase
    : `${normalizedBase}${path.sep}`;
  if (!resolved.startsWith(prefix)) {
    throw new ObjectNotFoundError();
  }
  return resolved;
}

export class ObjectStorageService {
  constructor() {}

  isLocalFallbackEnabled(): boolean {
    return !(process.env.PRIVATE_OBJECT_DIR || '').trim();
  }

  getLocalStorageDir(): string {
    return resolveDefaultLocalStorageDir();
  }

  getPublicObjectSearchPaths(): Array<string> {
    const pathsStr = process.env.PUBLIC_OBJECT_SEARCH_PATHS || '';
    const paths = Array.from(
      new Set(
        pathsStr
          .split(',')
          .map((path) => path.trim())
          .filter((path) => path.length > 0),
      ),
    );
    if (paths.length === 0) {
      throw new Error(
        "PUBLIC_OBJECT_SEARCH_PATHS not set. Create a bucket in 'Object Storage' " +
          'tool and set PUBLIC_OBJECT_SEARCH_PATHS env var (comma-separated paths).',
      );
    }
    return paths;
  }

  getPrivateObjectDir(): string {
    const dir = process.env.PRIVATE_OBJECT_DIR || '';
    if (!dir) {
      throw new Error(
        "PRIVATE_OBJECT_DIR not set. Create a bucket in 'Object Storage' " +
          'tool and set PRIVATE_OBJECT_DIR env var.',
      );
    }
    return dir;
  }

  async searchPublicObject(filePath: string): Promise<File | null> {
    for (const searchPath of this.getPublicObjectSearchPaths()) {
      const fullPath = `${searchPath}/${filePath}`;

      const { bucketName, objectName } = parseObjectPath(fullPath);
      const bucket = objectStorageClient.bucket(bucketName);
      const file = bucket.file(objectName);

      const [exists] = await file.exists();
      if (exists) {
        return file;
      }
    }

    return null;
  }

  async downloadObject(
    file: File,
    cacheTtlSec: number = 3600,
    rangeHeader?: string,
  ): Promise<Response> {
    const [metadata] = await file.getMetadata();
    const aclPolicy = await getObjectAclPolicy(file);
    const isPublic = aclPolicy?.visibility === 'public';

    const headers: Record<string, string> = {
      'Content-Type':
        (metadata.contentType as string) || 'application/octet-stream',
      'Cache-Control': `${isPublic ? 'public' : 'private'}, max-age=${cacheTtlSec}`,
      'Accept-Ranges': 'bytes',
      'Content-Disposition': 'inline',
    };

    const totalSize =
      metadata.size !== undefined && metadata.size !== null
        ? Number(metadata.size)
        : Number.NaN;

    const parsedRange = Number.isFinite(totalSize)
      ? parseByteRange(rangeHeader, totalSize)
      : null;

    if (parsedRange?.kind === 'unsatisfiable') {
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${totalSize}`,
          'Accept-Ranges': 'bytes',
        },
      });
    }

    if (parsedRange?.kind === 'range') {
      const { start, end } = parsedRange;
      const nodeStream = file.createReadStream({ start, end });
      const webStream = Readable.toWeb(nodeStream) as ReadableStream;
      headers['Content-Range'] = `bytes ${start}-${end}/${totalSize}`;
      headers['Content-Length'] = String(end - start + 1);
      return new Response(webStream, { status: 206, headers });
    }

    const nodeStream = file.createReadStream();
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;
    if (Number.isFinite(totalSize) && totalSize >= 0) {
      headers['Content-Length'] = String(totalSize);
    }

    return new Response(webStream, { status: 200, headers });
  }

  async getObjectEntityUploadURL(): Promise<string> {
    const privateObjectDir = this.getPrivateObjectDir();
    if (!privateObjectDir) {
      throw new Error(
        "PRIVATE_OBJECT_DIR not set. Create a bucket in 'Object Storage' " +
          'tool and set PRIVATE_OBJECT_DIR env var.',
      );
    }

    const objectId = randomUUID();
    const fullPath = `${privateObjectDir}/uploads/${objectId}`;

    const { bucketName, objectName } = parseObjectPath(fullPath);

    return signObjectURL({
      bucketName,
      objectName,
      method: 'PUT',
      ttlSec: 900,
    });
  }

  // Uploads a buffer to the private object dir under the given entity path
  // (e.g. "pdf-pages/<bookId>/1.jpg") and returns the normalized "/objects/..." path.
  async uploadBuffer(
    entityPath: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<string> {
    if (this.isLocalFallbackEnabled()) {
      const normalizedRel = normalizeRelativeEntityPath(entityPath);
      const baseDir = this.getLocalStorageDir();
      const targetPath = resolveContainedLocalPath(baseDir, normalizedRel);
      await fsp.mkdir(path.dirname(targetPath), { recursive: true });
      await fsp.writeFile(targetPath, buffer);
      await fsp.writeFile(
        `${targetPath}.meta.json`,
        JSON.stringify({
          contentType: contentType || inferContentTypeFromPath(targetPath),
          size: buffer.length,
          timeCreated: new Date().toISOString(),
        }),
        'utf-8',
      );
      return `/objects/${normalizedRel}`;
    }

    let entityDir = this.getPrivateObjectDir();
    if (!entityDir.endsWith('/')) {
      entityDir = `${entityDir}/`;
    }
    const fullPath = `${entityDir}${entityPath}`;
    const { bucketName, objectName } = parseObjectPath(fullPath);
    const bucket = objectStorageClient.bucket(bucketName);
    const file = bucket.file(objectName);
    await file.save(buffer, {
      contentType,
      metadata: { cacheControl: 'public, max-age=31536000' },
    });
    return `/objects/${entityPath}`;
  }

  async downloadObjectByPath(
    objectPath: string,
    opts: { cacheTtlSec?: number; rangeHeader?: string } = {},
  ): Promise<Response> {
    const cacheTtlSec = opts.cacheTtlSec ?? 3600;
    if (this.isLocalFallbackEnabled()) {
      if (!objectPath.startsWith('/objects/')) {
        throw new ObjectNotFoundError();
      }
      const normalizedRel = normalizeRelativeEntityPath(objectPath.slice('/objects/'.length));
      if (
        normalizedRel.endsWith('.meta.json') ||
        normalizedRel === SAVED_MARKER_FILENAME ||
        normalizedRel.endsWith(`/${SAVED_MARKER_FILENAME}`)
      ) {
        throw new ObjectNotFoundError();
      }
      const baseDir = this.getLocalStorageDir();
      const targetPath = resolveContainedLocalPath(baseDir, normalizedRel);

      let stat: fs.Stats;
      try {
        stat = await fsp.stat(targetPath);
        if (!stat.isFile()) throw new ObjectNotFoundError();
      } catch {
        throw new ObjectNotFoundError();
      }

      let contentType = inferContentTypeFromPath(targetPath);
      try {
        const metaRaw = await fsp.readFile(`${targetPath}.meta.json`, 'utf-8');
        const meta = JSON.parse(metaRaw) as { contentType?: string };
        if (typeof meta.contentType === 'string' && meta.contentType.trim()) {
          contentType = meta.contentType.trim();
        }
      } catch {
        // Fallback to inferred MIME type
      }

      const totalSize = stat.size;
      const headers: Record<string, string> = {
        'Content-Type': contentType,
        'Cache-Control': `public, max-age=${cacheTtlSec}`,
        'Accept-Ranges': 'bytes',
        'Content-Disposition': 'inline',
      };

      const parsedRange = parseByteRange(opts.rangeHeader, totalSize);
      if (parsedRange?.kind === 'unsatisfiable') {
        return new Response(null, {
          status: 416,
          headers: {
            'Content-Range': `bytes */${totalSize}`,
            'Accept-Ranges': 'bytes',
          },
        });
      }

      if (parsedRange?.kind === 'range') {
        const { start, end } = parsedRange;
        const chunkLength = end - start + 1;
        const nodeStream = fs.createReadStream(targetPath, { start, end });
        const webStream = Readable.toWeb(nodeStream) as ReadableStream;
        headers['Content-Range'] = `bytes ${start}-${end}/${totalSize}`;
        headers['Content-Length'] = String(chunkLength);
        return new Response(webStream, { status: 206, headers });
      }

      const nodeStream = fs.createReadStream(targetPath);
      const webStream = Readable.toWeb(nodeStream) as ReadableStream;
      headers['Content-Length'] = String(totalSize);
      return new Response(webStream, { status: 200, headers });
    }

    const file = await this.getObjectEntityFile(objectPath);
    return this.downloadObject(file, cacheTtlSec, opts.rangeHeader);
  }

  async getObjectEntityFile(objectPath: string): Promise<File> {
    if (!objectPath.startsWith('/objects/')) {
      throw new ObjectNotFoundError();
    }

    const parts = objectPath.slice(1).split('/');
    if (parts.length < 2) {
      throw new ObjectNotFoundError();
    }

    const entityId = parts.slice(1).join('/');
    let entityDir = this.getPrivateObjectDir();
    if (!entityDir.endsWith('/')) {
      entityDir = `${entityDir}/`;
    }
    const objectEntityPath = `${entityDir}${entityId}`;
    const { bucketName, objectName } = parseObjectPath(objectEntityPath);
    const bucket = objectStorageClient.bucket(bucketName);
    const objectFile = bucket.file(objectName);
    const [exists] = await objectFile.exists();
    if (!exists) {
      throw new ObjectNotFoundError();
    }
    return objectFile;
  }

  normalizeObjectEntityPath(rawPath: string): string {
    if (!rawPath.startsWith('https://storage.googleapis.com/')) {
      return rawPath;
    }

    const url = new URL(rawPath);
    const rawObjectPath = url.pathname;

    let objectEntityDir = this.getPrivateObjectDir();
    if (!objectEntityDir.endsWith('/')) {
      objectEntityDir = `${objectEntityDir}/`;
    }

    if (!rawObjectPath.startsWith(objectEntityDir)) {
      return rawObjectPath;
    }

    const entityId = rawObjectPath.slice(objectEntityDir.length);
    return `/objects/${entityId}`;
  }

  async trySetObjectEntityAclPolicy(
    rawPath: string,
    aclPolicy: ObjectAclPolicy,
  ): Promise<string> {
    const normalizedPath = this.normalizeObjectEntityPath(rawPath);
    if (!normalizedPath.startsWith('/')) {
      return normalizedPath;
    }

    const objectFile = await this.getObjectEntityFile(normalizedPath);
    await setObjectAclPolicy(objectFile, aclPolicy);
    return normalizedPath;
  }

  // Writes a tiny saved.marker file inside pdf-pages/<bookId>/ so orphan
  // cleanup never deletes a book that has been confirmed saved.
  async markPdfFolderSaved(bookId: string): Promise<void> {
    const markerEntityPath = normalizeRelativeEntityPath(
      `pdf-pages/${bookId}/${SAVED_MARKER_FILENAME}`,
    );
    const payload = Buffer.from(
      JSON.stringify({ savedAt: new Date().toISOString() }),
      'utf-8',
    );
    await this.uploadBuffer(markerEntityPath, payload, 'application/json');
  }

  // Deletes all page images stored under pdf-pages/<bookId>/ in the private dir.
  async deletePdfPages(bookId: string): Promise<void> {
    if (this.isLocalFallbackEnabled()) {
      const normalizedRel = normalizeRelativeEntityPath(`pdf-pages/${bookId}`);
      const targetDir = resolveContainedLocalPath(this.getLocalStorageDir(), normalizedRel);
      await fsp.rm(targetDir, { recursive: true, force: true });
      return;
    }

    let entityDir = this.getPrivateObjectDir();
    if (!entityDir.endsWith('/')) {
      entityDir = `${entityDir}/`;
    }
    const prefix = `${entityDir}pdf-pages/${bookId}/`;
    const { bucketName, objectName: prefixObject } = parseObjectPath(prefix);
    const bucket = objectStorageClient.bucket(bucketName);
    const [files] = await bucket.getFiles({ prefix: prefixObject });
    if (files.length === 0) return;
    await Promise.all(files.map(f => f.delete({ ignoreNotFound: true })));
  }

  // Lists all bookIds whose pdf-pages folder has files older than maxAgeMs,
  // then deletes each unprotected one. Skips any folder containing a saved.marker
  // file or where isProtectedBookId(bookId) returns true or throws (fail closed).
  // Best-effort: errors per-folder are swallowed.
  async deleteOrphanedPdfPageFolders(
    maxAgeMs: number,
    isProtectedBookId?: (bookId: string) => Promise<boolean>,
  ): Promise<number> {
    const isProtected = async (bookId: string): Promise<boolean> => {
      if (!isProtectedBookId) return false;
      try {
        return Boolean(await isProtectedBookId(bookId));
      } catch {
        // Fail closed: never delete when protection check fails.
        return true;
      }
    };

    let deletedCount = 0;

    if (this.isLocalFallbackEnabled()) {
      const pdfPagesRoot = resolveContainedLocalPath(this.getLocalStorageDir(), 'pdf-pages');
      let entries: fs.Dirent[];
      try {
        entries = await fsp.readdir(pdfPagesRoot, { withFileTypes: true });
      } catch {
        return 0;
      }
      const cutoff = Date.now() - maxAgeMs;
      await Promise.all(
        entries
          .filter((entry) => entry.isDirectory())
          .map(async (entry) => {
            try {
              const folderPath = resolveContainedLocalPath(pdfPagesRoot, entry.name);
              const files = await fsp.readdir(folderPath);
              if (files.includes(SAVED_MARKER_FILENAME)) {
                return;
              }
              if (await isProtected(entry.name)) {
                return;
              }
              if (files.length === 0) {
                await fsp.rm(folderPath, { recursive: true, force: true });
                deletedCount += 1;
                return;
              }
              let latestTime = 0;
              for (const fname of files) {
                const st = await fsp.stat(path.join(folderPath, fname));
                if (st.mtimeMs > latestTime) latestTime = st.mtimeMs;
              }
              if (latestTime > 0 && latestTime < cutoff) {
                await fsp.rm(folderPath, { recursive: true, force: true });
                deletedCount += 1;
              }
            } catch {
              // best-effort: ignore per-folder errors
            }
          }),
      );
      return deletedCount;
    }

    let entityDir = this.getPrivateObjectDir();
    if (!entityDir.endsWith('/')) {
      entityDir = `${entityDir}/`;
    }
    const prefix = `${entityDir}pdf-pages/`;
    const { bucketName, objectName: prefixObject } = parseObjectPath(prefix);
    const bucket = objectStorageClient.bucket(bucketName);
    const [files] = await bucket.getFiles({ prefix: prefixObject });
    if (files.length === 0) return 0;

    // Group files by bookId (the path component immediately after pdf-pages/)
    const bookIdToLatestTime = new Map<string, number>();
    const bookIdsWithIncompleteMetadata = new Set<string>();
    const savedBookIds = new Set<string>();
    for (const file of files) {
      // objectName looks like: <entityDir>/pdf-pages/<bookId>/<page>.jpg
      const afterPrefix = file.name.slice(prefixObject.length);
      const slashIdx = afterPrefix.indexOf('/');
      const bookId = slashIdx === -1 ? afterPrefix : afterPrefix.slice(0, slashIdx);
      const fileName = slashIdx === -1 ? '' : afterPrefix.slice(slashIdx + 1);
      if (!bookId) continue;
      if (fileName === SAVED_MARKER_FILENAME) {
        savedBookIds.add(bookId);
        continue;
      }
      const rawTimeCreated = file.metadata?.timeCreated;
      const timeCreated = rawTimeCreated
        ? new Date(rawTimeCreated as string).getTime()
        : Number.NaN;
      if (!Number.isFinite(timeCreated)) {
        // Missing metadata must never be treated as an old object. A cloud
        // listing can return incomplete file metadata during propagation or
        // transient storage failures; deleting that folder could remove an
        // active book's pages.
        bookIdsWithIncompleteMetadata.add(bookId);
        continue;
      }
      const existing = bookIdToLatestTime.get(bookId) ?? 0;
      if (timeCreated > existing) {
        bookIdToLatestTime.set(bookId, timeCreated);
      }
    }

    const cutoff = Date.now() - maxAgeMs;
    const deletions: Promise<void>[] = [];
    for (const [bookId, latestTime] of bookIdToLatestTime) {
      if (savedBookIds.has(bookId) || bookIdsWithIncompleteMetadata.has(bookId)) {
        continue;
      }
      if (latestTime < cutoff) {
        deletions.push(
          (async () => {
            try {
              if (await isProtected(bookId)) {
                return;
              }
              await this.deletePdfPages(bookId);
              deletedCount += 1;
            } catch {
              // best-effort: ignore per-folder errors
            }
          })(),
        );
      }
    }
    await Promise.all(deletions);
    return deletedCount;
  }

  async canAccessObjectEntity({
    userId,
    objectFile,
    requestedPermission,
  }: {
    userId?: string;
    objectFile: File;
    requestedPermission?: ObjectPermission;
  }): Promise<boolean> {
    return canAccessObject({
      userId,
      objectFile,
      requestedPermission: requestedPermission ?? ObjectPermission.READ,
    });
  }
}

export function parseObjectPath(path: string): {
  bucketName: string;
  objectName: string;
} {
  if (!path.startsWith('/')) {
    path = `/${path}`;
  }
  const pathParts = path.split('/');
  if (pathParts.length < 3) {
    throw new Error('Invalid path: must contain at least a bucket name');
  }

  const bucketName = pathParts[1];
  const objectName = pathParts.slice(2).join('/');

  return {
    bucketName,
    objectName,
  };
}

async function signObjectURL({
  bucketName,
  objectName,
  method,
  ttlSec,
}: {
  bucketName: string;
  objectName: string;
  method: 'GET' | 'PUT' | 'DELETE' | 'HEAD';
  ttlSec: number;
}): Promise<string> {
  const request = {
    bucket_name: bucketName,
    object_name: objectName,
    method,
    expires_at: new Date(Date.now() + ttlSec * 1000).toISOString(),
  };
  const response = await fetch(
    `${REPLIT_SIDECAR_ENDPOINT}/object-storage/signed-object-url`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!response.ok) {
    throw new Error(
      `Failed to sign object URL, errorcode: ${response.status}, ` +
        `make sure you're running on Replit`,
    );
  }

  const { signed_url: signedURL } = (await response.json()) as {
    signed_url: string;
  };
  return signedURL;
}
