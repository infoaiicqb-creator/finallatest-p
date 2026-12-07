import Razorpay from 'razorpay';
import crypto from 'crypto';
import dotenv from 'dotenv';
import db from './db.js';

dotenv.config();

/**
 * Resolve Razorpay Key ID strictly from server environment variables first
 * (never hardcoding credentials in source control).
 */
export function getRazorpayKeyId() {
  const envKey = String(process.env.RAZORPAY_KEY_ID || '').trim();
  if (envKey) return envKey;
  try {
    const settings = db.findOne('systemSettings', s => s.id === 'general');
    if (settings?.razorpayKeyId && String(settings.razorpayKeyId).trim()) {
      return String(settings.razorpayKeyId).trim();
    }
  } catch (_) {}
  return '';
}

/**
 * Resolve Razorpay LIVE Key Secret strictly on the backend (never expose via VITE_* or API responses).
 */
export function getRazorpayKeySecret() {
  const envSecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (envSecret) return envSecret;
  try {
    const settings = db.findOne('systemSettings', s => s.id === 'general');
    if (settings?.razorpayKeySecret && String(settings.razorpayKeySecret).trim()) {
      return String(settings.razorpayKeySecret).trim();
    }
  } catch (_) {}
  return '';
}

/**
 * Resolve Razorpay Webhook Secret strictly from RAZORPAY_WEBHOOK_SECRET on the backend.
 */
export function getWebhookSecret() {
  const envWebhook = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  if (envWebhook) return envWebhook;
  try {
    const settings = db.findOne('systemSettings', s => s.id === 'general');
    if (settings?.razorpayWebhookSecret && String(settings.razorpayWebhookSecret).trim()) {
      return String(settings.razorpayWebhookSecret).trim();
    }
  } catch (_) {}
  return '';
}

/**
 * Validate required Razorpay backend credentials explicitly so misconfigurations fail loudly.
 */
export function validateRazorpayConfig({ requireWebhookSecret = false } = {}) {
  const keyId = getRazorpayKeyId();
  const keySecret = getRazorpayKeySecret();
  const webhookSecret = getWebhookSecret();

  if (!keyId) {
    return {
      ok: false,
      code: 'MISSING_RAZORPAY_KEY_ID',
      message: 'Razorpay API Key ID (RAZORPAY_KEY_ID) is not configured on the server.',
    };
  }
  if (!keySecret) {
    return {
      ok: false,
      code: 'MISSING_RAZORPAY_KEY_SECRET',
      message: 'Razorpay API Key Secret (RAZORPAY_KEY_SECRET) is not configured on the server.',
    };
  }
  if (requireWebhookSecret && !webhookSecret) {
    return {
      ok: false,
      code: 'MISSING_WEBHOOK_SECRET',
      message: 'Razorpay Webhook Secret (RAZORPAY_WEBHOOK_SECRET) is not configured on the server.',
    };
  }
  return {
    ok: true,
    keyId,
    keySecret,
    webhookSecret,
    isLive: keyId.startsWith('rzp_live_'),
  };
}

export function getRazorpayInstance() {
  const key_id = getRazorpayKeyId();
  const key_secret = getRazorpayKeySecret();
  if (!key_id || !key_secret) {
    return null;
  }
  try {
    return new Razorpay({ key_id, key_secret });
  } catch (err) {
    console.warn('[Razorpay] Failed to initialize SDK instance:', err.message);
    return null;
  }
}

export const razorpay = getRazorpayInstance();
export const key_id = getRazorpayKeyId();

function safeTimingEqualHex(expectedHex, providedHex) {
  if (!expectedHex || !providedHex) return false;
  const a = Buffer.from(String(expectedHex).trim(), 'utf8');
  const b = Buffer.from(String(providedHex).trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Verify Razorpay checkout payment signature using HMAC SHA256 with RAZORPAY_KEY_SECRET.
 * Never bypasses signature verification in LIVE mode or production.
 */
export function verifyPaymentSignature({ razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return false;
  }

  const secret = getRazorpayKeySecret();
  if (!secret) {
    console.error('[Razorpay] Signature verification rejected: RAZORPAY_KEY_SECRET is missing.');
    return false;
  }

  try {
    const text = `${razorpayOrderId}|${razorpayPaymentId}`;
    const generatedSignature = crypto
      .createHmac('sha256', secret)
      .update(text)
      .digest('hex');

    return safeTimingEqualHex(generatedSignature, razorpaySignature);
  } catch (err) {
    console.error('[Razorpay] Signature verification error:', err.message);
    return false;
  }
}

/**
 * Verify Razorpay webhook signature using raw request body and RAZORPAY_WEBHOOK_SECRET.
 */
export function verifyWebhookSignature(rawBody, signature) {
  const secret = getWebhookSecret();
  if (!secret || !rawBody || !signature) return false;
  try {
    const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
    const expected = crypto
      .createHmac('sha256', secret)
      .update(bodyBuf)
      .digest('hex');
    return safeTimingEqualHex(expected, signature);
  } catch (err) {
    console.error('[Razorpay] Webhook signature verification error:', err.message);
    return false;
  }
}
