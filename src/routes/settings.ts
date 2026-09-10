import type { FastifyPluginAsync } from 'fastify';
import { requirePermission } from '../middlewares/rbac';
import { getSettings, updateSettings, uploadSettingsLogos, getEmailStatus, testEmail, testS3Connection, testDigitalOceanConnection } from '../controllers/settingsController';

const settingsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/settings', getSettings);
  fastify.put('/settings', { onRequest: [requirePermission('settings', 'canEdit')] }, updateSettings);
  fastify.post('/settings/upload-logos', { onRequest: [requirePermission('settings', 'canEdit')] }, uploadSettingsLogos);
  fastify.get('/settings/email-status', { onRequest: [requirePermission('settings', 'canView')] }, getEmailStatus);
  fastify.post('/settings/test-email', { onRequest: [requirePermission('settings', 'canEdit')] }, testEmail);
  fastify.post('/settings/test-s3', { onRequest: [requirePermission('settings', 'canEdit')] }, testS3Connection);
  fastify.post('/settings/test-digitalocean', { onRequest: [requirePermission('settings', 'canEdit')] }, testDigitalOceanConnection);
};

export default settingsRoutes;
