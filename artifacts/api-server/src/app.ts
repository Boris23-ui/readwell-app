import express, { type Express, type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

declare global {
  namespace Express {
    interface Request {
      rawBody?: Buffer;
    }
  }
}

const app: Express = express();
app.disable("x-powered-by");

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  next();
});

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());
app.use(
  express.json({
    limit: "2mb",
    verify: (req, _res, buf) => {
      (req as express.Request).rawBody = buf;
    },
  }),
);
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

app.use("/api", router);

// Structured JSON 404 for unknown API routes (never raw Express HTML)
app.use("/api", (_req: Request, res: Response) => {
  res.status(404).json({
    error: "API route not found",
    code: "NOT_FOUND",
  });
});

// Structured JSON error handler (malformed JSON, oversized payload, unexpected errors)
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err?.type === "entity.too.large" || err?.status === 413) {
    res.status(413).json({
      error: "Request payload is too large.",
      code: "PAYLOAD_TOO_LARGE",
    });
    return;
  }

  if (err instanceof SyntaxError && (err as any).status === 400 && "body" in err) {
    res.status(400).json({
      error: "Invalid JSON request body.",
      code: "INVALID_JSON",
    });
    return;
  }

  logger.error({ err }, "Unhandled Express error");
  res.status(typeof err?.status === "number" && err.status >= 400 && err.status < 600 ? err.status : 500).json({
    error: "Internal server error",
    code: "INTERNAL_ERROR",
  });
});

export default app;
