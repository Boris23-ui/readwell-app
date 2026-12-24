import { Router } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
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

  let nodeStream: Readable | null = null;
  let clientAborted = res.destroyed;

  const destroyUpstream = () => {
    clientAborted = true;
    if (nodeStream && !nodeStream.destroyed) {
      nodeStream.destroy();
    }
  };

  const onResClose = () => {
    if (!res.writableFinished) {
      destroyUpstream();
    }
  };

  req.once("aborted", destroyUpstream);
  res.once("close", onResClose);

  try {
    const response = await objectStorage.downloadObjectByPath(objectPath, {
      cacheTtlSec: 31536000,
      rangeHeader: typeof req.headers.range === "string" ? req.headers.range : undefined,
    });

    if (clientAborted || res.destroyed) {
      await response.body?.cancel().catch(() => {});
      return;
    }

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));

    if (response.body) {
      nodeStream = Readable.fromWeb(response.body as any);
      if (clientAborted || res.destroyed) {
        nodeStream.destroy();
        return;
      }
      await pipeline(nodeStream, res);
    } else {
      res.end();
    }
  } catch (err: any) {
    const isClientAbort =
      clientAborted ||
      err?.code === "ERR_STREAM_PREMATURE_CLOSE" ||
      err?.code === "ECONNRESET" ||
      err?.code === "EPIPE" ||
      err?.name === "AbortError";

    if (isClientAbort) {
      destroyUpstream();
      return;
    }

    if (err instanceof ObjectNotFoundError) {
      if (!res.headersSent) {
        res.status(404).json({ error: "Object not found" });
      }
      return;
    }

    logger.error({ err, objectPath }, "Failed to serve object");
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to serve object" });
    } else if (!res.writableEnded) {
      res.destroy();
    }
  } finally {
    req.off("aborted", destroyUpstream);
    res.off("close", onResClose);
  }
});

export default router;
