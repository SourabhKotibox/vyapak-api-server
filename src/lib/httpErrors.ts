import type { FastifyReply } from 'fastify';

export function sendControllerError(reply: FastifyReply, error: any, fallback = 'Request failed') {
  if (error?.name === 'CastError' || error?.name === 'BSONError') {
    return reply.status(400).send({ success: false, error: 'Invalid id or reference' });
  }
  if (error?.code === 11000) {
    return reply.status(409).send({
      success: false,
      error: 'A record with these unique fields already exists',
    });
  }
  if (error?.name === 'ValidationError') {
    return reply.status(400).send({ success: false, error: error.message });
  }
  const message = error?.message || fallback;
  const tooLarge = /file too large|request file too large|FST_REQ_FILE_TOO_LARGE/i.test(message);
  return reply.status(tooLarge ? 413 : 500).send({ success: false, error: message });
}
