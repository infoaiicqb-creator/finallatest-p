import express from 'express';
import { realtimeEvents, getLocalCollectionVersions, getGlobalCollectionVersions } from '../config/db.js';

const router = express.Router();

// Server-Sent Events (SSE) endpoint for instant multi-user real-time synchronization
router.get('/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, private');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  const sendEvent = (eventName, payload) => {
    try {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    } catch (_) {}
  };

  sendEvent('connected', {
    type: 'connected',
    versions: getLocalCollectionVersions(),
    at: new Date().toISOString(),
  });

  const onChange = (evt) => {
    sendEvent('change', {
      collection: evt.collection,
      op: evt.op,
      version: evt.version,
      at: evt.at,
    });
  };

  realtimeEvents.on('change', onChange);

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    } catch (_) {}
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    realtimeEvents.off('change', onChange);
  });
});

// Lightweight cross-instance Firestore version check for serverless synchronization
router.get('/versions', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    const versions = await getGlobalCollectionVersions();
    return res.json({
      success: true,
      versions,
      serverTime: Date.now(),
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch sync versions' });
  }
});

export default router;
