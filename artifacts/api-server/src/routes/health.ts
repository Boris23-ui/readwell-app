import { Router, type IRouter } from "express";
import { aiGateway } from "../lib/aiGateway";
import { isSupabaseConfigured } from "../lib/supabase";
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

  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    geminiConfigured,
    supabaseConfigured,
    paypalConfigured,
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

export default router;
