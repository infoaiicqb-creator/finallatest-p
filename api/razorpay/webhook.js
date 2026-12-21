import { handleWebhook } from '../controllers/paymentController.js';

// Disable Vercel's default body parser so raw request bytes stay intact for Razorpay HMAC SHA256 verification.
export const config = {
  api: {
    bodyParser: false,
  },
};

async function readRawRequestBuffer(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.rawBody === 'string') return Buffer.from(req.rawBody, 'utf8');
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');

  // When bodyParser: false, read raw stream chunks directly
  if (req.readable !== false) {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    if (chunks.length > 0) {
      return Buffer.concat(chunks);
    }
  }

  // Fallback if upstream middleware already parsed req.body object
  if (req.body && typeof req.body === 'object') {
    return Buffer.from(JSON.stringify(req.body), 'utf8');
  }
  return Buffer.alloc(0);
}

export default async function razorpayWebhookHandler(req, res) {
  if (typeof res.status !== 'function') {
    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
  }
  if (typeof res.json !== 'function') {
    res.json = (obj) => {
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.end(JSON.stringify(obj));
      return res;
    };
  }

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, private');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ success: false, message: 'Method Not Allowed. Use POST.' });
  }

  try {
    const rawBuf = await readRawRequestBuffer(req);
    const rawStr = rawBuf.toString('utf8');
    req.rawBodyBuffer = rawBuf;
    req.rawBody = rawStr;

    if (!req.body || Buffer.isBuffer(req.body) || typeof req.body === 'string') {
      try {
        req.body = rawStr.trim() ? JSON.parse(rawStr) : {};
      } catch (parseErr) {
        console.warn('[Razorpay Webhook] Invalid JSON payload received');
        return res.status(400).json({ success: false, message: 'Invalid JSON webhook payload.' });
      }
    }

    return await handleWebhook(req, res);
  } catch (err) {
    console.error('[Razorpay Webhook] Handler error:', err?.message || 'Unknown error');
    return res.status(500).json({ success: false, message: 'Webhook processing failure.' });
  }
}
