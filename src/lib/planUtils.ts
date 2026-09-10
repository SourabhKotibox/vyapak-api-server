import { SubscriptionPlanModel } from '../models/SubscriptionPlan';
import { PlanLimitModel } from '../models/PlanLimit';

export async function getPlanDownloadAllowed(user: any): Promise<boolean> {
  if (!user || user.status === 'banned' || user.status === 'suspended') return false;

  const isPaidActive =
    user.subscriptionStatus === 'active' &&
    (!user.subscriptionExpiry || new Date(user.subscriptionExpiry) > new Date());

  const activePlanName = isPaidActive ? (user.subscriptionPlan || 'free') : 'free';

  let limit = null;
  if (isPaidActive && user.subscriptionPlanId) {
    limit = await PlanLimitModel.findOne({ planId: user.subscriptionPlanId }).lean();
  }

  if (!limit) {
    const plan = await SubscriptionPlanModel.findOne({
      name: { $regex: new RegExp(`^${activePlanName}$`, 'i') },
    }).lean();
    if (plan) {
      limit = await PlanLimitModel.findOne({ planId: plan._id }).lean();
    }
  }

  return Boolean(limit?.downloadStatus);
}
