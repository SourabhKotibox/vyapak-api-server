import type { FastifyRequest, FastifyReply } from 'fastify';
import { SubscriptionPlanModel } from '../models/SubscriptionPlan';
import { PlanLimitModel } from '../models/PlanLimit';
import { SettingsModel } from '../models/Settings';
import { buildSubscriptionPlanUpdate, parseBoolean } from '../lib/planUpdate';
import { normalizePlanInterval, presentPlan } from '../lib/planInterval';
import { sendControllerError } from '../lib/httpErrors';

const loadCurrency = async () => {
  const settings = await SettingsModel.findOne().select('currencyCode currencySymbol').lean();
  return {
    currencyCode: settings?.currencyCode || 'INR',
    currencySymbol: settings?.currencySymbol || '₹',
  };
};

export const listSubscriptionPlans = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    const query = request.query as {
      page?: string;
      limit?: string;
    };
    const page = Math.max(1, parseInt(query.page || '1', 10));
    const limit = Math.min(100, Math.max(1, parseInt(query.limit || '20', 10)));

    const [plans, total, currency] = await Promise.all([
      SubscriptionPlanModel.find()
        .sort({ level: 1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      SubscriptionPlanModel.countDocuments(),
      loadCurrency(),
    ]);

    return reply.send({
      success: true,
      data: plans.map((plan) => presentPlan(plan, currency)),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error: any) {
    return reply.status(500).send({ success: false, error: error.message });
  }
};

export const getSubscriptionPlanById = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    const { id } = request.params as { id: string };
    const [plan, currency] = await Promise.all([
      SubscriptionPlanModel.findById(id).lean(),
      loadCurrency(),
    ]);

    if (!plan) {
      return reply.status(404).send({ success: false, error: 'Plan not found' });
    }

    return reply.send({
      success: true,
      data: presentPlan(plan, currency),
    });
  } catch (error: any) {
    return reply.status(500).send({ success: false, error: error.message });
  }
};

export const createSubscriptionPlan = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    const body = request.body as any;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const interval = normalizePlanInterval(
      body?.duration ?? body?.interval ?? body?.billingInterval ?? body?.durationType ?? body?.period,
      body?.durationValue
    );
    if (!name) {
      return reply.status(400).send({ success: false, error: 'Name and duration are required' });
    }
    if (!interval.ok) {
      return reply.status(400).send({ success: false, error: interval.error });
    }

    const numericPrice = parseFloat(body?.price);
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
      return reply.status(400).send({ success: false, error: 'Price must be a number of at least 0' });
    }
    const numericLevel = parseInt(body?.level || '1', 10);
    const numericDiscount = Math.max(0, Math.min(100, parseFloat(body?.discount || '0') || 0));
    const totalPrice = numericPrice * (1 - numericDiscount / 100);
    const status = body?.status === undefined ? true : parseBoolean(body.status);
    if (status === undefined) {
      return reply.status(400).send({ success: false, error: 'Status must be true or false' });
    }

    const plan = await SubscriptionPlanModel.create({
      name,
      duration: interval.duration,
      durationValue: interval.durationValue,
      price: numericPrice,
      discount: numericDiscount,
      totalPrice: Math.round(totalPrice * 100) / 100,
      status: name.toLowerCase() === 'free' ? true : status,
      description: body?.description || '',
      level: Number.isFinite(numericLevel) && numericLevel >= 1 ? numericLevel : 1,
    });

    const currency = await loadCurrency();
    return reply.status(201).send({
      success: true,
      data: presentPlan(plan, currency),
    });
  } catch (error: any) {
    return reply.status(500).send({ success: false, error: error.message });
  }
};

export const updateSubscriptionPlan = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    const { id } = request.params as { id: string };
    const existingPlan = await SubscriptionPlanModel.findById(id);
    if (!existingPlan) {
      return reply.status(404).send({ success: false, error: 'Plan not found' });
    }

    const { error, updateData } = buildSubscriptionPlanUpdate(request.body, existingPlan);
    if (error) {
      return reply.status(400).send({ success: false, error });
    }
    if (Object.keys(updateData).length === 0) {
      return reply.status(400).send({ success: false, error: 'No plan fields to update' });
    }

    const plan = await SubscriptionPlanModel.findByIdAndUpdate(
      id,
      { $set: updateData },
      { returnDocument: 'after', runValidators: true }
    ).lean();

    if (!plan) {
      return reply.status(404).send({ success: false, error: 'Plan not found' });
    }

    const currency = await loadCurrency();
    return reply.send({
      success: true,
      data: presentPlan(plan, currency),
    });
  } catch (error: any) {
    return sendControllerError(reply, error, 'Error updating plan');
  }
};

export const deleteSubscriptionPlan = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    const { id } = request.params as { id: string };

    const existingPlan = await SubscriptionPlanModel.findById(id);
    if (!existingPlan) {
      return reply.status(404).send({ success: false, error: 'Plan not found' });
    }
    if ((existingPlan.name || '').toLowerCase() === 'free') {
      return reply.status(400).send({ success: false, error: 'The Free plan cannot be deleted' });
    }
    await SubscriptionPlanModel.findByIdAndDelete(id);
    await PlanLimitModel.deleteMany({ planId: id });

    return reply.send({
      success: true,
      message: 'Plan deleted successfully',
    });
  } catch (error: any) {
    return reply.status(500).send({ success: false, error: error.message });
  }
};

export const bulkDeleteSubscriptionPlans = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    const { ids } = request.body as { ids: string[] };

    if (!Array.isArray(ids) || ids.length === 0) {
      return reply.status(400).send({ success: false, message: 'Invalid or empty ids array' });
    }

    const freePlan = await SubscriptionPlanModel.findOne({ name: { $regex: /^free$/i } }).lean();
    let safeIds = ids;
    if (freePlan && ids.includes(freePlan._id.toString())) {
      safeIds = ids.filter(id => id !== freePlan._id.toString());
    }

    if (safeIds.length === 0) {
      return reply.status(400).send({ success: false, message: 'No valid plans to delete. The Free plan cannot be deleted.' });
    }

    const result = await SubscriptionPlanModel.deleteMany({ _id: { $in: safeIds } });
    await PlanLimitModel.deleteMany({ planId: { $in: safeIds } });

    return reply.send({
      success: true,
      message: `${result.deletedCount} plans deleted successfully`,
      deletedCount: result.deletedCount,
    });
  } catch (error: any) {
    console.error('Error bulk deleting plans:', error);
    return reply.status(500).send({ success: false, message: 'Internal server error', error: error.message });
  }
};
