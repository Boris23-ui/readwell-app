import { Router, type IRouter } from "express";
import { aiGateway, resolveModelConfig } from "../lib/aiGateway";
import { getSupabaseAdmin, isSupabaseConfigured } from "../lib/supabase";
import {
  getPayPalEnvironment,
  isPayPalConfigured,
  isPayPalWebhookConfigured,
} from "../lib/paypal";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const geminiConfigured = aiGateway.isAvailable;
  const supabaseConfigured = isSupabaseConfigured();
  const paypalConfigured = isPayPalConfigured();
  const paypalEnvironment = getPayPalEnvironment();
  const paypalWebhookConfigured = isPayPalWebhookConfigured();
  const adminProtected = Boolean(process.env.ADMIN_SECRET?.trim());
  const models =
    typeof aiGateway.getModelConfig === "function"
      ? aiGateway.getModelConfig()
      : (({ textOnly, quiz, coach, lite }) => ({ textOnly, quiz, coach, lite }))(
          resolveModelConfig(),
        );

  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    geminiConfigured,
    supabaseConfigured,
    paypalConfigured,
    aiModels: models,
    readiness: {
      aiConfigured: geminiConfigured,
      geminiConfigured,
      supabaseConfigured,
      paypalConfigured,
      paypalEnvironment,
      paypalWebhookConfigured,
      adminProtected,
    },
  });
});

/**
 * GET /api/readyz
 *
 * Performs a lightweight live connectivity probe against Supabase Postgres
 * (with a 3s timeout) so orchestration and monitoring can verify end-to-end
 * backend readiness rather than only env-var presence.
 */
router.get("/readyz", async (_req, res) => {
  const supabaseConfigured = isSupabaseConfigured();
  const geminiConfigured = aiGateway.isAvailable;
  const paypalConfigured = isPayPalConfigured();

  let supabaseCheck: { ok: boolean; latencyMs?: number; reason?: string };

  if (!supabaseConfigured) {
    supabaseCheck = { ok: false, reason: "not_configured" };
  } else {
    const admin = getSupabaseAdmin();
    if (!admin) {
      supabaseCheck = { ok: false, reason: "client_unavailable" };
    } else {
      const start = Date.now();
      try {
        const probe = Promise.resolve(
          admin.from("users").select("id", { head: true, count: "exact" }).limit(1),
        );
        const timeout = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("timeout")), 3_000),
        );
        const { error } = await Promise.race([probe, timeout]);
        const latencyMs = Date.now() - start;
        if (error) {
          supabaseCheck = { ok: false, latencyMs, reason: error.code || "query_error" };
        } else {
          supabaseCheck = { ok: true, latencyMs };
        }
      } catch (err) {
        supabaseCheck = {
          ok: false,
          latencyMs: Date.now() - start,
          reason: err instanceof Error && err.message === "timeout" ? "timeout" : "network_error",
        };
      }
    }
  }

  const ok = !supabaseConfigured || supabaseCheck.ok;
  res.status(ok ? 200 : 503).json({
    status: ok ? "ok" : "degraded",
    timestamp: new Date().toISOString(),
    checks: {
      supabase: supabaseCheck,
      ai: { configured: geminiConfigured },
      paypal: { configured: paypalConfigured, environment: getPayPalEnvironment() },
    },
  });
});

export default router;
