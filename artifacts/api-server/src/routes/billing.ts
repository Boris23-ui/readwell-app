import { Router, type Response } from 'express';
import { optionalAuth, type AuthenticatedRequest } from '../middlewares/auth';
import { logger } from '../lib/logger';
import {
  PayPalError,
  cancelSubscription,
  captureOrder,
  createOrder,
  createSubscription,
  getOrder,
  getPayPalPlanId,
  getSubscription,
  hasRequiredPayPalWebhookHeaders,
  isPayPalConfigured,
  verifyWebhookSignature,
  type PayPalBillingCycle,
} from '../lib/paypal';
import {
  activateProOrder,
  activateProSubscription,
  buildUpgradeRequiredPayload,
  checkQuota,
  claimWebhookEvent,
  computeEffectiveTier,
  consumeUsage,
  getEntitlements,
  getOwnerByOrderId,
  getOwnerBySubscriptionId,
  getPlansCatalog,
  getSubscriptionRecord,
  isOrderRedeemed,
  markSubscriptionCancelled,
  markWebhookEventStatus,
  recordPendingCheckout,
  upsertSubscription,
} from '../lib/entitlements';

const router = Router();

const DEFAULT_APP_ORIGIN = process.env.APP_URL?.trim() || 'http://localhost:8081';

function parseBillingCycle(value: unknown): PayPalBillingCycle | null {
  if (value === 'monthly' || value === 'annual') return value;
  return null;
}

function validateRedirectUrl(raw: unknown, fallback: string): string | null {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function inferBillingCycleFromPlanId(
  planId: string | null,
  fallback?: PayPalBillingCycle | null,
): PayPalBillingCycle {
  if (planId) {
    const annualPlan = getPayPalPlanId('annual');
    if (annualPlan && planId === annualPlan) return 'annual';
    const monthlyPlan = getPayPalPlanId('monthly');
    if (monthlyPlan && planId === monthlyPlan) return 'monthly';
  }
  return fallback || 'monthly';
}

function inferBillingCycleFromReference(
  referenceId: string | null,
  fallback?: PayPalBillingCycle | null,
): PayPalBillingCycle {
  if (referenceId?.includes('annual')) return 'annual';
  if (referenceId?.includes('monthly')) return 'monthly';
  return fallback || 'monthly';
}

function handlePayPalRouteError(res: Response, err: unknown, context: string): void {
  if (err instanceof PayPalError) {
    res.status(err.status).json({
      code: err.code,
      error: err.message,
    });
    return;
  }
  logger.error({ err, context }, 'Unexpected billing route error');
  res.status(500).json({
    code: 'BILLING_INTERNAL_ERROR',
    error: 'Billing operation failed.',
  });
}

const ALLOWED_MOBILE_REDIRECT_SCHEMES = ['readwell:', 'exp:', 'exps:'] as const;
const ALLOWED_MOBILE_REDIRECT_PARAMS = [
  'status',
  'cancel',
  'plan',
  'cycle',
  'tokenPack',
  'token',
  'orderId',
  'subscription_id',
  'subscriptionId',
  'ba_token',
  'PayerID',
] as const;

function parseAllowedMobileRedirect(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (!/^(readwell|exp|exps):\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      !(ALLOWED_MOBILE_REDIRECT_SCHEMES as readonly string[]).includes(
        parsed.protocol.toLowerCase(),
      )
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// 1. Public plan catalog (zero secrets)
router.get('/billing/plans', (_req, res) => {
  res.json(getPlansCatalog());
});

// 1b. Mobile checkout return bridge (redirects PayPal HTTPS return back into allowed app scheme)
router.get('/billing/mobile-return', (req, res) => {
  const targetUrl = parseAllowedMobileRedirect(req.query.appRedirect);
  if (!targetUrl) {
    res.status(400).json({
      code: 'INVALID_APP_REDIRECT',
      error: 'appRedirect must use an allowed app scheme (readwell://, exp://, or exps://).',
    });
    return;
  }

  for (const key of ALLOWED_MOBILE_REDIRECT_PARAMS) {
    const value = req.query[key];
    if (typeof value === 'string' && !/[\r\n\u0000-\u001f\u007f]/.test(value)) {
      targetUrl.searchParams.set(key, value);
    }
  }

  res.redirect(302, targetUrl.toString());
});

// 2. Current user entitlements & usage
router.get(
  '/billing/entitlements',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const snapshot = await getEntitlements(req.user!.id);
      res.json(snapshot);
    } catch (err) {
      logger.error({ err }, 'Failed to load entitlements');
      res.status(500).json({ error: 'Failed to load entitlements' });
    }
  },
);

// 3. Create PayPal Subscription (or Order v2 fallback if plan IDs unset)
router.post(
  '/billing/paypal/create-subscription',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body ?? {}) as {
      billingCycle?: unknown;
      returnUrl?: unknown;
      cancelUrl?: unknown;
    };

    const billingCycle = parseBillingCycle(body.billingCycle);
    if (!billingCycle) {
      res.status(400).json({
        code: 'INVALID_BILLING_CYCLE',
        error: 'billingCycle must be "monthly" or "annual".',
      });
      return;
    }

    const returnUrl = validateRedirectUrl(
      body.returnUrl,
      `${DEFAULT_APP_ORIGIN}/billing?status=success`,
    );
    const cancelUrl = validateRedirectUrl(
      body.cancelUrl,
      `${DEFAULT_APP_ORIGIN}/billing?status=cancelled`,
    );
    if (!returnUrl || !cancelUrl) {
      res.status(400).json({
        code: 'INVALID_REDIRECT_URL',
        error: 'returnUrl and cancelUrl must be valid HTTP(S) URLs.',
      });
      return;
    }

    if (!isPayPalConfigured()) {
      res.status(503).json({
        code: 'BILLING_NOT_CONFIGURED',
        message: 'PayPal billing is not configured on the server.',
      });
      return;
    }

    const userId = req.user!.id;

    try {
      const planId = getPayPalPlanId(billingCycle);
      if (planId) {
        const result = await createSubscription({
          billingCycle,
          userId,
          returnUrl,
          cancelUrl,
          subscriberEmail: req.user?.email,
        });

        await recordPendingCheckout({
          userId,
          billingCycle,
          subscriptionId: result.subscriptionId,
          planId: result.planId,
        });

        res.json({
          mode: 'subscription',
          subscriptionId: result.subscriptionId,
          approvalUrl: result.approvalUrl,
          status: result.status,
        });
        return;
      }

      // Orders v2 fallback mode when client credentials exist without billing plan IDs
      const order = await createOrder({
        billingCycle,
        userId,
        returnUrl,
        cancelUrl,
      });

      await recordPendingCheckout({
        userId,
        billingCycle,
        orderId: order.orderId,
      });

      res.json({
        mode: 'order',
        orderId: order.orderId,
        approvalUrl: order.approvalUrl,
        status: order.status,
      });
    } catch (err) {
      handlePayPalRouteError(res, err, 'create-subscription');
    }
  },
);

// 4. Explicit PayPal Orders v2 checkout
router.post(
  '/billing/paypal/create-order',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body ?? {}) as {
      billingCycle?: unknown;
      returnUrl?: unknown;
      cancelUrl?: unknown;
    };

    const billingCycle = parseBillingCycle(body.billingCycle);
    if (!billingCycle) {
      res.status(400).json({
        code: 'INVALID_BILLING_CYCLE',
        error: 'billingCycle must be "monthly" or "annual".',
      });
      return;
    }

    const returnUrl = validateRedirectUrl(
      body.returnUrl,
      `${DEFAULT_APP_ORIGIN}/billing?status=success`,
    );
    const cancelUrl = validateRedirectUrl(
      body.cancelUrl,
      `${DEFAULT_APP_ORIGIN}/billing?status=cancelled`,
    );
    if (!returnUrl || !cancelUrl) {
      res.status(400).json({
        code: 'INVALID_REDIRECT_URL',
        error: 'returnUrl and cancelUrl must be valid HTTP(S) URLs.',
      });
      return;
    }

    if (!isPayPalConfigured()) {
      res.status(503).json({
        code: 'BILLING_NOT_CONFIGURED',
        message: 'PayPal billing is not configured on the server.',
      });
      return;
    }

    const userId = req.user!.id;

    try {
      const order = await createOrder({
        billingCycle,
        userId,
        returnUrl,
        cancelUrl,
      });

      await recordPendingCheckout({
        userId,
        billingCycle,
        orderId: order.orderId,
      });

      res.json({
        orderId: order.orderId,
        approvalUrl: order.approvalUrl,
        status: order.status,
      });
    } catch (err) {
      handlePayPalRouteError(res, err, 'create-order');
    }
  },
);

// 5. Server-side PayPal checkout verification & activation
router.post(
  '/billing/paypal/confirm',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    const body = (req.body ?? {}) as {
      subscriptionId?: unknown;
      orderId?: unknown;
      billingCycle?: unknown;
    };

    const subscriptionId =
      typeof body.subscriptionId === 'string' && body.subscriptionId.trim()
        ? body.subscriptionId.trim()
        : undefined;
    const orderId =
      typeof body.orderId === 'string' && body.orderId.trim()
        ? body.orderId.trim()
        : undefined;
    const requestedCycle = parseBillingCycle(body.billingCycle);

    if (!subscriptionId && !orderId) {
      res.status(400).json({
        code: 'INVALID_INPUT',
        error: 'subscriptionId or orderId is required.',
      });
      return;
    }

    if (!isPayPalConfigured()) {
      res.status(503).json({
        code: 'BILLING_NOT_CONFIGURED',
        message: 'PayPal billing is not configured on the server.',
      });
      return;
    }

    const userId = req.user!.id;

    try {
      if (subscriptionId) {
        const sub = await getSubscription(subscriptionId);
        const pendingOwner = await getOwnerBySubscriptionId(sub.id);

        if (
          (sub.customId && sub.customId !== userId) ||
          (!sub.customId && pendingOwner !== userId)
        ) {
          res.status(403).json({
            code: 'FORBIDDEN',
            error: 'Subscription does not belong to the current user.',
          });
          return;
        }

        if (sub.status !== 'ACTIVE' && sub.status !== 'APPROVED') {
          res.status(402).json({
            code: 'PAYMENT_NOT_VERIFIED',
            status: sub.status,
            message: 'Subscription has not been approved or activated by PayPal.',
          });
          return;
        }

        const billingCycle = inferBillingCycleFromPlanId(sub.planId, requestedCycle);
        await activateProSubscription({
          userId,
          billingCycle,
          subscriptionId: sub.id,
          planId: sub.planId,
          payerId: sub.payerId,
          currentPeriodEnd: sub.currentPeriodEnd,
        });

        const updated = await getEntitlements(userId);
        res.json(updated);
        return;
      }

      if (orderId) {
        const existingOrder = await getOrder(orderId);
        const pendingOwner = await getOwnerByOrderId(existingOrder.id);

        // Ownership MUST be verified BEFORE calling captureOrder()
        if (
          (existingOrder.customId && existingOrder.customId !== userId) ||
          (!existingOrder.customId && pendingOwner !== userId)
        ) {
          res.status(403).json({
            code: 'FORBIDDEN',
            error: 'Order does not belong to the current user.',
          });
          return;
        }

        if (await isOrderRedeemed(userId, existingOrder.id)) {
          res.status(409).json({
            code: 'ORDER_ALREADY_REDEEMED',
            error: 'This PayPal order has already been redeemed.',
          });
          return;
        }

        let finalOrder = existingOrder;
        if (existingOrder.status === 'APPROVED') {
          finalOrder = await captureOrder(existingOrder.id);
        } else if (existingOrder.status !== 'COMPLETED') {
          res.status(402).json({
            code: 'PAYMENT_NOT_VERIFIED',
            status: existingOrder.status,
            message: 'Order has not been approved by PayPal.',
          });
          return;
        }

        if (
          finalOrder.status !== 'COMPLETED' ||
          (finalOrder.captureStatus && finalOrder.captureStatus !== 'COMPLETED')
        ) {
          res.status(402).json({
            code: 'PAYMENT_NOT_VERIFIED',
            status: finalOrder.status,
            message: 'Order capture was not completed by PayPal.',
          });
          return;
        }

        const billingCycle = inferBillingCycleFromReference(
          finalOrder.referenceId,
          requestedCycle,
        );
        await activateProOrder({
          userId,
          billingCycle,
          orderId: finalOrder.id,
          payerId: finalOrder.payerId,
        });

        const updated = await getEntitlements(userId);
        res.json(updated);
      }
    } catch (err) {
      handlePayPalRouteError(res, err, 'confirm');
    }
  },
);

// 6. Cancel active subscription
router.post(
  '/billing/paypal/cancel',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user!.id;
    const body = (req.body ?? {}) as { reason?: unknown };
    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim()
        : 'Cancelled by user in Lire';

    try {
      const record = await getSubscriptionRecord(userId);
      const effectiveTier = computeEffectiveTier(record);
      if (effectiveTier !== 'pro' || record.status === 'inactive') {
        res.status(404).json({
          code: 'NO_ACTIVE_SUBSCRIPTION',
          error: 'No active Pro subscription found.',
        });
        return;
      }

      if (record.status === 'cancelled' && record.cancelAtPeriodEnd) {
        const current = await getEntitlements(userId);
        res.json(current);
        return;
      }

      if (record.paypalSubscriptionId) {
        if (!isPayPalConfigured()) {
          res.status(503).json({
            code: 'BILLING_NOT_CONFIGURED',
            message: 'PayPal billing is not configured on the server.',
          });
          return;
        }
        await cancelSubscription(record.paypalSubscriptionId, reason);
      }

      await markSubscriptionCancelled(userId);
      const updated = await getEntitlements(userId);
      res.json(updated);
    } catch (err) {
      handlePayPalRouteError(res, err, 'cancel');
    }
  },
);

// 7. PayPal Webhook Listener (signature-verified + idempotent)
router.post('/billing/paypal/webhook', async (req, res) => {
  if (!hasRequiredPayPalWebhookHeaders(req.headers)) {
    res.status(401).json({
      code: 'INVALID_WEBHOOK_SIGNATURE',
      error: 'Missing PayPal webhook signature headers.',
    });
    return;
  }

  try {
    const verification = await verifyWebhookSignature({
      headers: req.headers,
      webhookEvent: req.body,
    });
    if (!verification.verified) {
      res.status(401).json({
        code: 'INVALID_WEBHOOK_SIGNATURE',
        error: 'Invalid PayPal webhook signature.',
      });
      return;
    }
  } catch (err) {
    handlePayPalRouteError(res, err, 'webhook-verify');
    return;
  }

  const event = req.body as Record<string, any> | undefined;
  const eventId = typeof event?.id === 'string' ? event.id.trim() : '';
  const eventType = typeof event?.event_type === 'string' ? event.event_type.trim() : '';

  if (!eventId || !eventType) {
    res.status(400).json({
      code: 'INVALID_WEBHOOK_PAYLOAD',
      error: 'Webhook event id and event_type are required.',
    });
    return;
  }

  const resource = (event?.resource ?? {}) as Record<string, any>;
  const resourceType =
    typeof event?.resource_type === 'string' ? event.resource_type : null;
  const resourceId = typeof resource?.id === 'string' ? resource.id : null;

  let targetUserId: string | null =
    typeof resource?.custom_id === 'string' && resource.custom_id.trim()
      ? resource.custom_id.trim()
      : null;

  const subIdFromResource =
    typeof resource?.billing_agreement_id === 'string'
      ? resource.billing_agreement_id
      : resourceType === 'subscription' || eventType.startsWith('BILLING.SUBSCRIPTION.')
      ? resourceId
      : null;

  const orderIdFromResource =
    typeof resource?.supplementary_data?.related_ids?.order_id === 'string'
      ? resource.supplementary_data.related_ids.order_id
      : resourceType === 'checkout-order' || eventType.startsWith('CHECKOUT.ORDER.')
      ? resourceId
      : null;

  if (!targetUserId && subIdFromResource) {
    targetUserId = await getOwnerBySubscriptionId(subIdFromResource);
  }
  if (!targetUserId && orderIdFromResource) {
    targetUserId = await getOwnerByOrderId(orderIdFromResource);
  }

  const claim = await claimWebhookEvent({
    eventId,
    eventType,
    resourceType,
    resourceId,
    userId: targetUserId,
    payload: event,
  });

  if (claim.duplicate) {
    res.json({ received: true, duplicate: true, eventId });
    return;
  }

  let outcome: 'processed' | 'ignored' = 'processed';

  try {
    if (!targetUserId) {
      outcome = 'ignored';
    } else if (
      eventType === 'BILLING.SUBSCRIPTION.ACTIVATED' ||
      eventType === 'BILLING.SUBSCRIPTION.RENEWED' ||
      eventType === 'BILLING.SUBSCRIPTION.RE-ACTIVATED' ||
      eventType === 'PAYMENT.SALE.COMPLETED'
    ) {
      const planId = typeof resource?.plan_id === 'string' ? resource.plan_id : null;
      const existing = await getSubscriptionRecord(targetUserId);
      const billingCycle = inferBillingCycleFromPlanId(
        planId,
        existing.billingCycle,
      );
      let nextBillingTime: string | undefined =
        typeof resource?.billing_info?.next_billing_time === 'string' &&
        Number.isFinite(Date.parse(resource.billing_info.next_billing_time))
          ? resource.billing_info.next_billing_time
          : undefined;

      if (
        !nextBillingTime &&
        eventType !== 'PAYMENT.SALE.COMPLETED' &&
        eventType !== 'BILLING.SUBSCRIPTION.RENEWED' &&
        existing.currentPeriodEnd
      ) {
        const existingEndMs = Date.parse(existing.currentPeriodEnd);
        if (Number.isFinite(existingEndMs) && existingEndMs > Date.now()) {
          nextBillingTime = existing.currentPeriodEnd;
        }
      }

      await activateProSubscription({
        userId: targetUserId,
        billingCycle,
        subscriptionId: subIdFromResource || existing.paypalSubscriptionId || resourceId || eventId,
        planId: planId ?? existing.paypalPlanId,
        payerId:
          typeof resource?.subscriber?.payer_id === 'string'
            ? resource.subscriber.payer_id
            : existing.paypalPayerId,
        currentPeriodEnd: nextBillingTime,
      });
    } else if (eventType === 'BILLING.SUBSCRIPTION.CANCELLED') {
      await markSubscriptionCancelled(targetUserId);
    } else if (eventType === 'BILLING.SUBSCRIPTION.SUSPENDED') {
      await upsertSubscription(targetUserId, {
        tier: 'free',
        status: 'suspended',
      });
    } else if (eventType === 'BILLING.SUBSCRIPTION.EXPIRED') {
      await upsertSubscription(targetUserId, {
        tier: 'free',
        status: 'expired',
      });
    } else if (eventType === 'BILLING.SUBSCRIPTION.PAYMENT.FAILED') {
      await upsertSubscription(targetUserId, {
        status: 'past_due',
      });
    } else if (
      eventType === 'PAYMENT.CAPTURE.COMPLETED' ||
      eventType === 'CHECKOUT.ORDER.COMPLETED'
    ) {
      const existing = await getSubscriptionRecord(targetUserId);
      const referenceId =
        typeof resource?.purchase_units?.[0]?.reference_id === 'string'
          ? resource.purchase_units[0].reference_id
          : null;
      const billingCycle = inferBillingCycleFromReference(
        referenceId,
        existing.billingCycle,
      );

      const webhookOrderId = orderIdFromResource || resourceId || eventId;
      if (await isOrderRedeemed(targetUserId, webhookOrderId)) {
        outcome = 'ignored';
      } else {
        await activateProOrder({
          userId: targetUserId,
          billingCycle,
          orderId: webhookOrderId,
          payerId:
            typeof resource?.payer?.payer_id === 'string'
              ? resource.payer.payer_id
              : existing.paypalPayerId,
        });
      }
    } else {
      outcome = 'ignored';
    }

    await markWebhookEventStatus({
      eventId,
      eventType,
      status: outcome,
      resourceType,
      resourceId,
      userId: targetUserId,
      payload: event,
    });

    res.json({ received: true, eventId, status: outcome });
  } catch (err) {
    await markWebhookEventStatus({
      eventId,
      eventType,
      status: 'failed',
      resourceType,
      resourceId,
      userId: targetUserId,
      payload: event,
    });
    logger.error({ err, eventId, eventType }, 'Failed to process PayPal webhook');
    res.status(500).json({
      code: 'WEBHOOK_PROCESSING_FAILED',
      error: 'Failed to process PayPal webhook.',
    });
  }
});

// 8. Browser extension monthly save quota enforcement
router.post(
  '/billing/usage/extension-save',
  optionalAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user!.id;
    try {
      const quota = await checkQuota(userId, 'extensionMonthlySaves', 1);
      if (!quota.allowed) {
        res.status(402).json(
          buildUpgradeRequiredPayload({
            feature: 'extensionMonthlySaves',
            tier: quota.entitlement.tier,
            limit: quota.limit ?? 5,
            used: quota.used,
          }),
        );
        return;
      }

      const usage = await consumeUsage(userId, 'extensionSavesMonth', 1);
      const remaining =
        quota.limit === null
          ? null
          : Math.max(0, quota.limit - usage.extensionSavesMonth);

      res.json({
        allowed: true,
        tier: quota.entitlement.tier,
        limit: quota.limit,
        used: usage.extensionSavesMonth,
        remaining,
        usage,
      });
    } catch (err) {
      logger.error({ err, userId }, 'Failed to record extension save usage');
      res.status(500).json({ error: 'Failed to record extension save usage' });
    }
  },
);

export default router;
