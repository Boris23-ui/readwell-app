import { Router } from "express";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { logger } from "../lib/logger";

const router = Router();
const objectStorage = new ObjectStorageService();

// Serve stored objects (original PDFs, rendered page images, uploaded source files)
// via opaque /objects/... URLs with HTTP Range support for smooth PDF streaming.
router.get("/storage/objects/*splat", async (req, res) => {
  const splat = (req.params as any).splat;
  const rest = Array.isArray(splat) ? splat.join("/") : splat;
  const objectPath = `/objects/${rest}`;
  try {
    const response = await objectStorage.downloadObjectByPath(objectPath, {
      cacheTtlSec: 31536000,
      rangeHeader: typeof req.headers.range === "string" ? req.headers.range : undefined,
    });
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      const reader = response.body.getReader();
      const pump = async (): Promise<void> => {
        const { done, value } = await reader.read();
        if (done) {
          res.end();
          return;
        }
        res.write(Buffer.from(value));
        await pump();
      };
      await pump();
    } else {
      res.end();
    }
  } catch (err) {
    if (err instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "Object not found" });
      return;
    }
    logger.error({ err, objectPath }, "Failed to serve object");
    if (!res.headersSent) res.status(500).json({ error: "Failed to serve object" });
  }
});

export default router;
