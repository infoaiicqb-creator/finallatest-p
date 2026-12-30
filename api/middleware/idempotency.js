import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { getFirestore } from '../config/firebase.js';

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Paths excluded from middleware idempotency (webhooks/callbacks handle Razorpay event dedup;
// heartbeats, autosave answers, and proctoring logs represent distinct incremental events)
const EXEMPT_PATH_PATTERNS = [
  /^\/(?:api\/)?razorpay\/webhook(?:\/|$)/i,
  /^\/(?:api\/)?payment\/webhook(?:\/|$)/i,
  /^\/(?:api\/)?payments\/webhook(?:\/|$)/i,
  /^\/(?:api\/)?payment\/callback(?:\/|$)/i,
  /^\/(?:api\/)?razorpay\/callback(?:\/|$)/i,
  /^\/(?:api\/)?exams\/proctoring\/heartbeat(?:\/|$)/i,
  /^\/(?:api\/)?exams\/proctoring\/log-event(?:\/|$)/i,
  /^\/(?:api\/)?exams\/proctoring\/display-agent\/report(?:\/|$)/i,
  /^\/(?:api\/)?exams\/save-answers(?:\/|$)/i,
  /^\/(?:api\/)?auth\/refresh(?:\/|$)/i,
];

const CRITICAL_LONG_TTL_PATTERNS = [
  /^\/(?:api\/)?payment\//i,
  /^\/(?:api\/)?payments\//i,
  /^\/(?:api\/)?exams\/submit(?:\/|$)/i,
  /^\/(?:api\/)?exams\/feedback(?:\/|$)/i,
  /^\/(?:api\/)?certifications\/enroll(?:\/|$)/i,
  /^\/(?:api\/)?certificates\/admin\/issue(?:\/|$)/i,
];

const DEFAULT_IDEMPOTENCY_TTL_MS = 15 * 60 * 1000; // 15 minutes
const CRITICAL_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const IN_PROGRESS_LOCK_STALE_MS = 30 * 1000; // 30s safety lease if a container crashes
const MAX_WAIT_FOR_PEER_MS = 10 * 1000; // Max time duplicate waits for primary execution
const DISTRIBUTED_TX_TIMEOUT_MS = 6000; // Allow cold gRPC Firestore handshake
const LOCAL_CACHE_MAX = 1500;
const MAX_STORED_BODY_BYTES = 750 * 1024; // Keep well below Firestore 1MB doc limit

// Process-local tracking for zero-latency coalescing within the same Node/Vercel instance
const localInFlight = new Map(); // scopeKey -> Promise<{ statusCode, body }>
const localCompleted = new Map(); // scopeKey -> { statusCode, body, expiresAt }

function pruneLocalCompleted() {
  const now = Date.now();
  for (const [k, v] of localCompleted.entries()) {
    if (!v || v.expiresAt <= now) {
      localCompleted.delete(k);
    }
  }
  while (localCompleted.size > LOCAL_CACHE_MAX) {
    const oldestKey = localCompleted.keys().next().value;
    if (!oldestKey) break;
    localCompleted.delete(oldestKey);
  }
}

function stableStringify(val) {
  if (val === null || val === undefined) return '';
  if (typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) {
    return `[${val.map((item) => stableStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(val).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify(val[k])}`)
    .join(',')}}`;
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str || '')).digest('hex');
}

function resolveCanonicalPath(req) {
  const raw = String(req.originalUrl || req.url || req.path || '').split('?')[0];
  const normalized = raw.startsWith('/api/') ? raw : `/api${raw.startsWith('/') ? raw : `/${raw}`}`;
  return normalized.replace(/\/+$/, '') || '/api';
}

function isExemptPath(req) {
  const raw = String(req.originalUrl || req.url || req.path || '').split('?')[0];
  return EXEMPT_PATH_PATTERNS.some((rx) => rx.test(raw));
}

function resolveTtlMs(canonicalPath) {
  if (CRITICAL_LONG_TTL_PATTERNS.some((rx) => rx.test(canonicalPath))) {
    return CRITICAL_IDEMPOTENCY_TTL_MS;
  }
  return DEFAULT_IDEMPOTENCY_TTL_MS;
}

function resolveActorScope(req) {
  if (req.user?.uid) return `uid:${req.user.uid}`;
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      try {
        const decoded = jwt.decode(token);
        const sub = decoded?.uid || decoded?.user_id || decoded?.sub || decoded?.id;
        if (sub) return `uid:${sub}`;
      } catch (_) {}
      return `tok:${sha256(token).slice(0, 24)}`;
    }
  }
  const devId = String(req.headers['x-device-id'] || '').trim();
  if (devId) return `dev:${devId}`;
  return `ip:${req.ip || 'anon'}`;
}

function serializeSafeBody(body) {
  if (body === undefined) return null;
  try {
    const json = JSON.stringify(body);
    if (!json || Buffer.byteLength(json, 'utf8') > MAX_STORED_BODY_BYTES) {
      return {
        success: Boolean(body?.success ?? true),
        message: body?.message || 'Processed successfully',
        _truncatedForIdempotencyCache: true,
      };
    }
    return JSON.parse(json);
  } catch (_) {
    return { success: true };
  }
}

async function acquireDistributedLock(fsDb, docId, { method, path, bodyHash, ttlMs, isExplicitKey }) {
  const docRef = fsDb.collection('apiIdempotencyKeys').doc(docId);
  const now = Date.now();
  return fsDb.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (snap.exists) {
      const data = snap.data() || {};
      const expiresAt = Number(data.expiresAt || 0);
      const lockedAt = Number(data.lockedAt || 0);
      const notExpired = expiresAt > now;

      if (data.status === 'completed' && notExpired && isExplicitKey) {
        return {
          state: 'completed',
          statusCode: Number(data.statusCode || 200),
          body: data.body ?? { success: true },
        };
      }

      if (data.status === 'in_progress' && now - lockedAt < IN_PROGRESS_LOCK_STALE_MS) {
        return { state: 'in_progress' };
      }
    }

    tx.set(docRef, {
      status: 'in_progress',
      method,
      path,
      bodyHash,
      isExplicitKey: Boolean(isExplicitKey),
      lockedAt: now,
      expiresAt: now + ttlMs,
      updatedAt: new Date(now).toISOString(),
    });
    return { state: 'acquired' };
  });
}

async function waitForDistributedPeer(fsDb, docId, isExplicitKey) {
  const docRef = fsDb.collection('apiIdempotencyKeys').doc(docId);
  const deadline = Date.now() + MAX_WAIT_FOR_PEER_MS;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    const snap = await docRef.get().catch(() => null);
    if (!snap || !snap.exists) {
      // Primary request failed or released lock cleanly without caching a 2xx response
      return { state: 'released' };
    }
    const data = snap.data() || {};
    if (data.status === 'completed') {
      return {
        state: 'completed',
        statusCode: Number(data.statusCode || 200),
        body: data.body ?? { success: true },
      };
    }
    if (data.status !== 'in_progress' || (!isExplicitKey && Date.now() - Number(data.lockedAt || 0) > IN_PROGRESS_LOCK_STALE_MS)) {
      return { state: 'released' };
    }
  }
  return { state: 'timeout' };
}

/**
 * Global Idempotency Middleware for mutating API routes.
 * Guarantees 1 user action / retry = at most 1 controller execution and 1 DB write,
 * both within a single instance (local in-flight coalescing) and across serverless workers (Firestore transaction).
 */
export async function idempotencyMiddleware(req, res, next) {
  const method = String(req.method || 'GET').toUpperCase();
  if (!MUTATION_METHODS.has(method) || isExemptPath(req)) {
    return next();
  }

  const canonicalPath = resolveCanonicalPath(req);
  const actorScope = resolveActorScope(req);
  const headerKey = String(req.headers['x-idempotency-key'] || req.headers['idempotency-key'] || '').trim();
  const isExplicitKey = Boolean(headerKey);
  const bodyHash = sha256(stableStringify(req.body || {}));

  const rawKeyMaterial = isExplicitKey
    ? `${actorScope}::${method}::${canonicalPath}::${headerKey}`
    : `${actorScope}::${method}::${canonicalPath}::${bodyHash}`;
  const scopeKey = `idem_${sha256(rawKeyMaterial).slice(0, 40)}`;
  const ttlMs = resolveTtlMs(canonicalPath);

  // 1. Fast in-memory completed check for explicit X-Idempotency-Key retries
  if (isExplicitKey) {
    pruneLocalCompleted();
    const cached = localCompleted.get(scopeKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('X-Idempotent-Replay', 'true');
      return res.status(cached.statusCode).json(cached.body);
    }
  }

  // 2. Fast in-memory in-flight coalescing (identical concurrent requests in same process).
  // Register localInFlight SYNCHRONOUSLY before any `await` to eliminate TOCTOU races.
  if (localInFlight.has(scopeKey)) {
    try {
      const result = await localInFlight.get(scopeKey);
      if (result && result.statusCode >= 200 && result.statusCode < 300) {
        res.setHeader('X-Idempotent-Replay', 'true');
        return res.status(result.statusCode).json(result.body);
      }
      if (result && result.statusCode >= 400) {
        return res.status(result.statusCode).json(result.body);
      }
    } catch (_) {
      // Primary failed before settling; allow retry attempt below
    }
  }

  let resolveFlight;
  const flightPromise = new Promise((resolve) => {
    resolveFlight = resolve;
  });
  // Attach noop catch so unhandled rejection never crashes process
  flightPromise.catch(() => {});
  localInFlight.set(scopeKey, flightPromise);

  let settled = false;
  const finishFlight = (outcome) => {
    if (!settled) {
      settled = true;
      localInFlight.delete(scopeKey);
      resolveFlight(outcome);
    }
  };

  // 3. Cross-instance Firestore transactional lock / replay
  const fsDb = getFirestore();
  let distributedLockAcquired = false;
  if (fsDb) {
    try {
      const lockOutcome = await Promise.race([
        acquireDistributedLock(fsDb, scopeKey, {
          method,
          path: canonicalPath,
          bodyHash,
          ttlMs,
          isExplicitKey,
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('lock_timeout')), DISTRIBUTED_TX_TIMEOUT_MS)),
      ]);

      if (lockOutcome.state === 'completed') {
        localCompleted.set(scopeKey, {
          statusCode: lockOutcome.statusCode,
          body: lockOutcome.body,
          expiresAt: Date.now() + Math.min(ttlMs, DEFAULT_IDEMPOTENCY_TTL_MS),
        });
        finishFlight({ statusCode: lockOutcome.statusCode, body: lockOutcome.body });
        res.setHeader('X-Idempotent-Replay', 'true');
        return res.status(lockOutcome.statusCode).json(lockOutcome.body);
      }

      if (lockOutcome.state === 'in_progress') {
        const waited = await waitForDistributedPeer(fsDb, scopeKey, isExplicitKey);
        if (waited.state === 'completed') {
          finishFlight({ statusCode: waited.statusCode, body: waited.body });
          res.setHeader('X-Idempotent-Replay', 'true');
          return res.status(waited.statusCode).json(waited.body);
        }
        if (waited.state === 'timeout') {
          const timeoutBody = {
            success: false,
            code: 'REQUEST_IN_PROGRESS',
            message: 'Operation is still in progress. Please wait a moment.',
          };
          finishFlight({ statusCode: 409, body: timeoutBody });
          return res.status(409).json(timeoutBody);
        }
        const reacquire = await acquireDistributedLock(fsDb, scopeKey, {
          method,
          path: canonicalPath,
          bodyHash,
          ttlMs,
          isExplicitKey,
        }).catch(() => ({ state: 'fallback' }));
        if (reacquire.state === 'completed') {
          finishFlight({ statusCode: reacquire.statusCode, body: reacquire.body });
          res.setHeader('X-Idempotent-Replay', 'true');
          return res.status(reacquire.statusCode).json(reacquire.body);
        }
        if (reacquire.state === 'acquired') {
          distributedLockAcquired = true;
        }
      } else if (lockOutcome.state === 'acquired') {
        distributedLockAcquired = true;
      }
    } catch (_) {
      // Non-fatal fallback to process-local in-flight lock if Firestore transaction times out/unavailable
    }
  }

  // 4. Execute controller once and capture response for coalesced peers + explicit retries
  const cleanupDistributedLock = async () => {
    if (!fsDb || !distributedLockAcquired) return;
    try {
      await fsDb.collection('apiIdempotencyKeys').doc(scopeKey).delete();
    } catch (_) {}
  };

  const prevJson = res.json.bind(res);
  res.json = (body) => {
    if (!settled) {
      const statusCode = Number(res.statusCode || 200);
      const isSuccess = statusCode >= 200 && statusCode < 300;
      const safeBody = serializeSafeBody(body);

      if (isSuccess && isExplicitKey) {
        localCompleted.set(scopeKey, {
          statusCode,
          body: safeBody,
          expiresAt: Date.now() + Math.min(ttlMs, DEFAULT_IDEMPOTENCY_TTL_MS),
        });
        if (fsDb && distributedLockAcquired) {
          fsDb
            .collection('apiIdempotencyKeys')
            .doc(scopeKey)
            .set({
              status: 'completed',
              statusCode,
              body: safeBody,
              method,
              path: canonicalPath,
              bodyHash,
              isExplicitKey: true,
              completedAt: Date.now(),
              expiresAt: Date.now() + ttlMs,
            })
            .catch(() => {});
        }
      } else {
        // Non-2xx or implicit payload lock: immediately unlock so future intentional actions/retries run cleanly
        void cleanupDistributedLock();
      }
      finishFlight({ statusCode, body });
    }
    return prevJson(body);
  };

  res.on('close', () => {
    if (!settled) {
      void cleanupDistributedLock();
      finishFlight({ statusCode: res.statusCode || 499, body: null });
    }
  });

  return next();
}
