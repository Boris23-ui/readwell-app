import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from './auth';
import {
  type BooleanFeature,
  type EntitlementSnapshot,
  type QuotaFeature,
  buildUpgradeRequiredPayload,
  checkFeatureAccess,
  checkQuota,
  getEntitlements,
} from '../lib/entitlements';

export interface EntitlementRequest extends AuthenticatedRequest {
  entitlement?: EntitlementSnapshot;
}

export async function attachEntitlement(
  req: EntitlementRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const userId = req.user?.id ?? 'guest:session';
  req.entitlement = await getEntitlements(userId);
  next();
}

export function requireFeature(feature: BooleanFeature, customMessage?: string) {
  return async (
    req: EntitlementRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const userId = req.user?.id ?? 'guest:session';
    const { allowed, entitlement } = await checkFeatureAccess(userId, feature);
    req.entitlement = entitlement;

    if (!allowed) {
      res.status(402).json(
        buildUpgradeRequiredPayload({
          feature,
          tier: entitlement.tier,
          limit: 0,
          used: 0,
          message: customMessage,
        }),
      );
      return;
    }

    next();
  };
}

export function requireQuota(
  feature: Exclude<QuotaFeature, 'maxPdfPages'>,
  customMessage?: string,
) {
  return async (
    req: EntitlementRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const userId = req.user?.id ?? 'guest:session';
    const result = await checkQuota(userId, feature, 1);
    req.entitlement = result.entitlement;

    if (!result.allowed) {
      res.status(402).json(
        buildUpgradeRequiredPayload({
          feature,
          tier: result.entitlement.tier,
          limit: result.limit ?? 0,
          used: result.used,
          message: customMessage,
        }),
      );
      return;
    }

    next();
  };
}
