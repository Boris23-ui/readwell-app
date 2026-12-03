import { Router, type NextFunction, type Request, type Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { tokenBudget } from '../lib/tokenBudget';
import { aiGateway, resolveModelConfig } from '../lib/aiGateway';
import { objectStorageClient, ObjectStorageService, parseObjectPath } from '../lib/objectStorage';

const router = Router();
const objectStorageService = new ObjectStorageService();

function constantTimeEquals(a: string, b: string): boolean {
  const hashA = createHash('sha256').update(a).digest();
  const hashB = createHash('sha256').update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

export function requireAdminSecret(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const expected = process.env.ADMIN_SECRET?.trim();
  if (!expected) {
    res.status(503).json({
      error: 'Admin endpoints are disabled because ADMIN_SECRET is not configured.',
      code: 'ADMIN_NOT_CONFIGURED',
    });
    return;
  }

  const headerSecret =
    typeof req.headers['x-admin-secret'] === 'string'
      ? req.headers['x-admin-secret'].trim()
      : '';
  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const bearerSecret = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const provided = headerSecret || bearerSecret;

  if (!provided || !constantTimeEquals(provided, expected)) {
    res.status(401).json({
      error: 'Unauthorized',
      code: 'ADMIN_UNAUTHORIZED',
    });
    return;
  }

  next();
}

router.use('/admin', requireAdminSecret);

/**
 * GET /api/admin/token-usage
 *
 * Returns current token consumption stats, cache hit rate, daily budget,
 * and recent usage entries. Useful for monitoring API cost.
 */
router.get('/admin/token-usage', (_req, res) => {
  const budgetStats = tokenBudget.getStats();
  const cacheStats = aiGateway.getCacheStats();
  const aiModels =
    typeof aiGateway.getModelConfig === 'function'
      ? aiGateway.getModelConfig()
      : (({ textOnly, quiz, coach, lite }) => ({ textOnly, quiz, coach, lite }))(
          resolveModelConfig(),
        );

  res.json({
    ...budgetStats,
    ...cacheStats,
    aiAvailable: aiGateway.isAvailable,
    aiModels,
  });
});

/**
 * GET /api/admin/storage-stats
 *
 * Returns current object storage usage for PDF pages (count and bytes).
 * Useful for monitoring storage cost and orphan cleanup effectiveness.
 */
router.get('/admin/storage-stats', async (_req, res) => {
  try {
    let entityDir = objectStorageService.getPrivateObjectDir();
    if (!entityDir.endsWith('/')) {
      entityDir = `${entityDir}/`;
    }
    const prefix = `${entityDir}pdf-pages/`;
    
    const { bucketName, objectName } = parseObjectPath(prefix);
    
    const bucket = objectStorageClient.bucket(bucketName);
    const [files] = await bucket.getFiles({ prefix: objectName });
    
    let totalBytes = 0;
    const bookIds = new Set<string>();
    
    for (const file of files) {
      totalBytes += Number(file.metadata?.size || 0);
      const afterPrefix = file.name.slice(objectName.length);
      const bookId = afterPrefix.split('/')[0];
      if (bookId) {
        bookIds.add(bookId);
      }
    }

    res.json({
      status: 'success',
      totalFiles: files.length,
      totalBytes,
      totalBooksStored: bookIds.size,
      prefix: objectName,
    });
  } catch (err) {
    console.error('Storage stats error:', err);
    res.status(500).json({ error: 'Failed to fetch storage stats' });
  }
});

export default router;
