import { requirePermission } from '../middlewares/rbac';
import type { FastifyPluginAsync } from 'fastify';
import {
  getAllEpisodes,
  getEpisodeById,
  createEpisode,
  updateEpisode,
  deleteEpisode,
  getSeasons,
} from '../controllers/episodeController';

const episodes: FastifyPluginAsync = async (fastify) => {
  fastify.get('/', { onRequest: [requirePermission('shows', 'canView')] }, getAllEpisodes);
  fastify.post('/', { onRequest: [requirePermission('shows', 'canCreate')] }, createEpisode);
  fastify.get('/seasons', { onRequest: [requirePermission('shows', 'canView')] }, getSeasons);
  fastify.get('/:id', { onRequest: [requirePermission('shows', 'canView')] }, getEpisodeById);
  fastify.put('/:id', { onRequest: [requirePermission('shows', 'canEdit')] }, updateEpisode);
  // Lock lives on banners.ts as PATCH /episodes/:episodeId/lock.
  // Registering it again here crashes startup: Fastify treats both as PATCH /api/episodes/:id/lock.
  fastify.delete('/:id', { onRequest: [requirePermission('shows', 'canDelete')] }, deleteEpisode);
};

export default episodes;
