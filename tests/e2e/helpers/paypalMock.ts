import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, randomUUID } from "node:crypto";

export interface MockSubscription {
  id: string;
  planId: string;
  customId?: string;
  status: "APPROVAL_PENDING" | "ACTIVE" | "CANCELLED" | "SUSPENDED" | "EXPIRED";
  nextBillingTime: string;
}

export interface MockOrder {
  id: string;
  customId?: string;
  amount: string;
  status: "CREATED" | "APPROVED" | "COMPLETED" | "VOIDED";
}

export interface SignedWebhookPayload {
  rawBody: string;
  headers: Record<string, string>;
}

export interface PayPalMockServer {
  baseUrl: string;
  webhookId: string;
  subscriptions: Map<string, MockSubscription>;
  orders: Map<string, MockOrder>;
  verifyRequests: Array<Record<string, unknown>>;
  approveSubscription: (id: string) => void;
  setSubscriptionStatus: (id: string, status: MockSubscription["status"]) => void;
  approveOrder: (id: string) => void;
  signWebhook: (event: Record<string, unknown>) => SignedWebhookPayload;
  close: () => Promise<void>;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readJsonBody(
  rawBody: string,
): { ok: true; body: Record<string, any> } | { ok: false } {
  if (!rawBody.trim()) {
    return { ok: true, body: {} };
  }
  try {
    const parsed = JSON.parse(rawBody);
    if (!isPlainObject(parsed)) {
      return { ok: false };
    }
    return { ok: true, body: parsed };
  } catch {
    return { ok: false };
  }
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function startPayPalMockServer(options?: {
  webhookId?: string;
}): Promise<PayPalMockServer> {
  const webhookId = options?.webhookId ?? "WH-MOCK-READWELL-001";
  const subscriptions = new Map<string, MockSubscription>();
  const orders = new Map<string, MockOrder>();
  const signedPayloads = new Map<string, { canonicalBody: string; sig: string }>();
  const verifyRequests: Array<Record<string, unknown>> = [];
  let seq = 1;
  let baseUrl = "";

  const server = http.createServer(async (req, res) => {
    const method = (req.method || "GET").toUpperCase();
    const urlPath = (req.url || "/").split("?")[0];
    const rawBody = await readBody(req);
    // 1. OAuth2 Token (form-urlencoded, not JSON)
    if (method === "POST" && urlPath === "/v1/oauth2/token") {
      sendJson(res, 200, {
        scope: "https://uri.paypal.com/services/subscriptions",
        access_token: "mock-paypal-access-token",
        token_type: "Bearer",
        app_id: "APP-MOCK-READWELL",
        expires_in: 32400,
      });
      return;
    }

    const parsedBody = readJsonBody(rawBody);
    if (!parsedBody.ok) {
      sendJson(res, 400, {
        name: "INVALID_REQUEST",
        message: "Request body is not valid JSON.",
      });
      return;
    }
    const body = parsedBody.body;

    // 2. Create Subscription
    if (method === "POST" && urlPath === "/v1/billing/subscriptions") {
      const id = `I-MOCKSUB-${seq++}-${randomUUID().slice(0, 6).toUpperCase()}`;
      const sub: MockSubscription = {
        id,
        planId: String(body.plan_id || "P-MOCK-MONTHLY"),
        customId: typeof body.custom_id === "string" ? body.custom_id : undefined,
        status: "APPROVAL_PENDING",
        nextBillingTime: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      };
      subscriptions.set(id, sub);
      sendJson(res, 201, {
        id: sub.id,
        status: sub.status,
        plan_id: sub.planId,
        custom_id: sub.customId,
        links: [
          {
            href: `${baseUrl}/checkout/subscribe?ba_token=${sub.id}`,
            rel: "approve",
            method: "GET",
          },
        ],
      });
      return;
    }

    // 3. Get Subscription
    const subMatch = urlPath.match(/^\/v1\/billing\/subscriptions\/([^/]+)$/);
    if (method === "GET" && subMatch) {
      const sub = subscriptions.get(decodeURIComponent(subMatch[1]));
      if (!sub) {
        sendJson(res, 404, { name: "RESOURCE_NOT_FOUND", message: "Subscription not found" });
        return;
      }
      sendJson(res, 200, {
        id: sub.id,
        status: sub.status,
        plan_id: sub.planId,
        custom_id: sub.customId,
        billing_info: {
          next_billing_time: sub.nextBillingTime,
        },
      });
      return;
    }

    // 4. Cancel Subscription
    const cancelMatch = urlPath.match(/^\/v1\/billing\/subscriptions\/([^/]+)\/cancel$/);
    if (method === "POST" && cancelMatch) {
      const sub = subscriptions.get(decodeURIComponent(cancelMatch[1]));
      if (!sub) {
        sendJson(res, 404, { name: "RESOURCE_NOT_FOUND", message: "Subscription not found" });
        return;
      }
      sub.status = "CANCELLED";
      res.writeHead(204);
      res.end();
      return;
    }

    // 5. Create Order v2
    if (method === "POST" && urlPath === "/v2/checkout/orders") {
      const id = `MOCKORD-${seq++}-${randomUUID().slice(0, 6).toUpperCase()}`;
      const purchaseUnit = Array.isArray(body.purchase_units) ? body.purchase_units[0] : undefined;
      const order: MockOrder = {
        id,
        customId: typeof purchaseUnit?.custom_id === "string" ? purchaseUnit.custom_id : undefined,
        amount: String(purchaseUnit?.amount?.value || "4.99"),
        status: "CREATED",
      };
      orders.set(id, order);
      sendJson(res, 201, {
        id: order.id,
        status: order.status,
        links: [
          {
            href: `${baseUrl}/checkoutnow?token=${order.id}`,
            rel: "approve",
            method: "GET",
          },
        ],
      });
      return;
    }

    // 6. Get Order v2
    const orderMatch = urlPath.match(/^\/v2\/checkout\/orders\/([^/]+)$/);
    if (method === "GET" && orderMatch) {
      const order = orders.get(decodeURIComponent(orderMatch[1]));
      if (!order) {
        sendJson(res, 404, { name: "RESOURCE_NOT_FOUND", message: "Order not found" });
        return;
      }
      sendJson(res, 200, {
        id: order.id,
        status: order.status,
        purchase_units: [
          {
            custom_id: order.customId,
            amount: { currency_code: "USD", value: order.amount },
          },
        ],
      });
      return;
    }

    // 7. Capture Order v2
    const captureMatch = urlPath.match(/^\/v2\/checkout\/orders\/([^/]+)\/capture$/);
    if (method === "POST" && captureMatch) {
      const order = orders.get(decodeURIComponent(captureMatch[1]));
      if (!order) {
        sendJson(res, 404, { name: "RESOURCE_NOT_FOUND", message: "Order not found" });
        return;
      }
      if (order.status !== "APPROVED" && order.status !== "COMPLETED") {
        sendJson(res, 422, {
          name: "UNPROCESSABLE_ENTITY",
          message: "Order has not been approved by payer.",
        });
        return;
      }
      order.status = "COMPLETED";
      sendJson(res, 201, {
        id: order.id,
        status: "COMPLETED",
        purchase_units: [
          {
            custom_id: order.customId,
            payments: {
              captures: [
                {
                  id: `CAP-${order.id}`,
                  status: "COMPLETED",
                  amount: { currency_code: "USD", value: order.amount },
                },
              ],
            },
          },
        ],
      });
      return;
    }

    // 8. Verify Webhook Signature
    if (method === "POST" && urlPath === "/v1/notifications/verify-webhook-signature") {
      verifyRequests.push(body);
      const reqWebhookId = String(body.webhook_id || "");
      const transmissionId = String(body.transmission_id || "");
      const transmissionSig = String(body.transmission_sig || "");
      const webhookEvent = body.webhook_event;

      if (
        !reqWebhookId ||
        reqWebhookId !== webhookId ||
        !transmissionId ||
        !transmissionSig ||
        !isPlainObject(webhookEvent)
      ) {
        sendJson(res, 200, { verification_status: "FAILURE" });
        return;
      }

      const registered = signedPayloads.get(transmissionId);
      if (registered) {
        const matchesSig = transmissionSig === registered.sig;
        const matchesBody = canonicalJson(webhookEvent) === registered.canonicalBody;
        sendJson(res, 200, {
          verification_status: matchesSig && matchesBody ? "SUCCESS" : "FAILURE",
        });
        return;
      }

      // Allow explicit test signature when not pre-registered, reject everything else
      const ok = transmissionSig.startsWith("valid-");
      sendJson(res, 200, {
        verification_status: ok ? "SUCCESS" : "FAILURE",
      });
      return;
    }

    sendJson(res, 404, { error: `Unhandled mock PayPal route: ${method} ${urlPath}` });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Failed to bind PayPal mock server");
  }
  baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    webhookId,
    subscriptions,
    orders,
    verifyRequests,
    approveSubscription: (id: string) => {
      const sub = subscriptions.get(id);
      if (!sub) throw new Error(`Mock subscription not found: ${id}`);
      sub.status = "ACTIVE";
    },
    setSubscriptionStatus: (id: string, status: MockSubscription["status"]) => {
      const sub = subscriptions.get(id);
      if (!sub) throw new Error(`Mock subscription not found: ${id}`);
      sub.status = status;
    },
    approveOrder: (id: string) => {
      const order = orders.get(id);
      if (!order) throw new Error(`Mock order not found: ${id}`);
      order.status = "APPROVED";
    },
    signWebhook: (event: Record<string, unknown>): SignedWebhookPayload => {
      const transmissionId = `tx-${randomUUID()}`;
      const transmissionTime = new Date().toISOString();
      const rawBody = JSON.stringify(event);
      const canonicalBody = canonicalJson(event);
      const sig =
        "sig-" +
        createHash("sha256")
          .update(`${webhookId}:${transmissionId}:${canonicalBody}`)
          .digest("hex");
      signedPayloads.set(transmissionId, { canonicalBody, sig });
      return {
        rawBody,
        headers: {
          "content-type": "application/json",
          "paypal-transmission-id": transmissionId,
          "paypal-transmission-time": transmissionTime,
          "paypal-cert-url": "https://api.sandbox.paypal.com/v1/notifications/certs/CERT-MOCK",
          "paypal-auth-algo": "SHA256withRSA",
          "paypal-transmission-sig": sig,
        },
      };
    },
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
