import assert from 'node:assert/strict';
import test from 'node:test';

test('the full app registers every route and reaches ready()', async () => {
  const mongoose = await import('mongoose');
  mongoose.set('bufferCommands', false);

  const { default: app } = await import('../app.js');
  try {
    await app.ready();
    const tree = app.printRoutes();
    const lockRoutes = tree.match(/\/lock \(PATCH\)/g) || [];
    assert.equal(
      lockRoutes.length,
      1,
      `expected one PATCH lock route, got ${lockRoutes.length}`
    );
  } finally {
    await app.close();
    await mongoose.disconnect().catch(() => undefined);
  }
});
