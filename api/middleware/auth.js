import jwt from 'jsonwebtoken';
import db from '../config/db.js';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { getAuth, getFirestore } from '../config/firebase.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function getJwtSecret() {
  return process.env.JWT_SECRET || 'aicqb_production_jwt_secret_key_2026_international_auth';
}

// Bounded in-memory cache for verified Firebase ID tokens (avoids 200-600ms re-verification per request)
const verifiedTokenCache = new Map();
const TOKEN_CACHE_MAX = 500;
const TOKEN_CACHE_TTL_MS = 5 * 60 * 1000;

// Short-lived per-UID cache for auth/session state (avoids redundant Firestore reads on concurrent bursts while preserving instant local invalidation)
const authUserStateCache = new Map();
const AUTH_STATE_TTL_MS = 3000;

export function invalidateAuthUserCache(uid) {
  if (!uid) return;
  authUserStateCache.delete(String(uid));
}

const GOOGLE_X509_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let googleCertsCache = { certs: null, expiresAt: 0 };

async function getFirebasePublicCerts() {
  if (googleCertsCache.certs && googleCertsCache.expiresAt > Date.now()) {
    return googleCertsCache.certs;
  }
  const resp = await fetch(GOOGLE_X509_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase public certificates (${resp.status})`);
  }
  const certs = await resp.json();
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]) * 1000, 6 * 60 * 60 * 1000) : 60 * 60 * 1000;
  googleCertsCache = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

export async function verifyFirebaseTokenWithPublicKeys(token, { ignoreExpiration = false } = {}) {
  const decodedComplete = jwt.decode(token, { complete: true });
  if (!decodedComplete || !decodedComplete.header || !decodedComplete.payload) {
    throw new Error('Malformed Firebase authentication token.');
  }
  const { kid, alg } = decodedComplete.header;
  if (alg !== 'RS256' || !kid) {
    throw new Error('Invalid Firebase token header.');
  }

  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'aiicqb';
  let certs = await getFirebasePublicCerts();
  let certPem = certs[kid];
  if (!certPem) {
    googleCertsCache.expiresAt = 0;
    certs = await getFirebasePublicCerts();
    certPem = certs[kid];
  }
  if (!certPem) {
    throw new Error('Unable to verify Firebase token signing key.');
  }

  const verified = jwt.verify(token, certPem, {
    algorithms: ['RS256'],
    audience: projectId,
    issuer: `https://securetoken.google.com/${projectId}`,
    ignoreExpiration,
  });

  if (ignoreExpiration && verified.exp && Date.now() - verified.exp * 1000 > 30 * 24 * 60 * 60 * 1000) {
    const expiredErr = new Error('Session expired. Please log in again.');
    expiredErr.name = 'TokenExpiredError';
    throw expiredErr;
  }

  const uid = String(verified.user_id || verified.sub || '').trim();
  if (!uid) {
    throw new Error('Firebase token missing subject UID.');
  }
  return {
    uid,
    id: uid,
    email: verified.email || '',
    fullName: verified.name || (verified.email ? verified.email.split('@')[0] : 'Candidate'),
    emailVerified: Boolean(verified.email_verified),
    role: 'Candidate',
    authProvider: 'firebase',
    exp: verified.exp,
  };
}

/**
 * Universal Token Verifier:
 * Cryptographically verifies both Google Firebase Auth ID tokens (RS256)
 * and Express custom JWT tokens (HS256). Never trusts unverified payloads.
 */
async function verifyAnyToken(token) {
  const cached = verifiedTokenCache.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.claims;
  }

  const decodedComplete = jwt.decode(token, { complete: true });
  const unverified = decodedComplete?.payload || null;
  const headerAlg = decodedComplete?.header?.alg || '';
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'aiicqb';
  const isFirebaseToken = Boolean(
    unverified &&
      headerAlg === 'RS256' &&
      (unverified.iss === `https://securetoken.google.com/${projectId}` ||
        unverified.aud === projectId ||
        unverified.firebase)
  );

  if (isFirebaseToken) {
    const fbAuth = getAuth();
    let claims = null;
    if (fbAuth) {
      // Strictly verify via Firebase Admin SDK; never fall back to unverified decode
      const fbDecoded = await fbAuth.verifyIdToken(token);
      claims = {
        uid: fbDecoded.uid,
        id: fbDecoded.uid,
        email: fbDecoded.email || '',
        fullName: fbDecoded.name || (fbDecoded.email ? fbDecoded.email.split('@')[0] : 'Candidate'),
        emailVerified: fbDecoded.email_verified || false,
        role: 'Candidate',
        authProvider: 'firebase',
        exp: fbDecoded.exp,
      };
    } else {
      // When Admin SDK is uninitialized (e.g., serverless without SA env), verify RS256 signature via Google's public x509 certs
      claims = await verifyFirebaseTokenWithPublicKeys(token);
    }

    const expMs = claims.exp ? claims.exp * 1000 : Date.now() + TOKEN_CACHE_TTL_MS;
    if (verifiedTokenCache.size >= TOKEN_CACHE_MAX) {
      verifiedTokenCache.delete(verifiedTokenCache.keys().next().value);
    }
    verifiedTokenCache.set(token, {
      claims,
      expiresAt: Math.min(expMs, Date.now() + TOKEN_CACHE_TTL_MS),
    });
    return claims;
  }

  // Internal Express HS256 JWT
  return jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
}

async function resolveUserFromDbOrFirestore(decoded) {
  if (!decoded) return null;
  const emailLower = (decoded.email || '').toLowerCase().trim();
  const uidVal = decoded.uid || decoded.id;

  let userDoc = db.findOne(
    'users',
    u => (uidVal && (u.uid === uidVal || u.id === uidVal)) || (emailLower && u.email?.toLowerCase() === emailLower)
  );
  if (userDoc) return userDoc;

  const fsDb = getFirestore();
  if (!fsDb) return null;

  try {
    if (uidVal) {
      const snap = await fsDb.collection('users').doc(String(uidVal)).get();
      if (snap.exists) {
        userDoc = { id: snap.id, ...snap.data() };
      }
    }
    if (!userDoc && emailLower) {
      const q = await fsDb.collection('users').where('email', '==', emailLower).limit(1).get();
      if (!q.empty) {
        userDoc = { id: q.docs[0].id, ...q.docs[0].data() };
      }
    }
    if (userDoc) {
      db.hydrateDoc('users', userDoc.id || userDoc.uid || uidVal, userDoc);
    }
  } catch (err) {
    console.warn('[Auth Middleware] Firestore user lookup notice:', err.message);
  }
  return userDoc;
}

export async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Authentication required. Please log in.' });
  }

  const token = authHeader.split(' ')[1];
  if (!token || token === 'undefined' || token === 'null') {
    return res.status(401).json({ success: false, message: 'Invalid authentication token. Please log in.' });
  }

  try {
    const decoded = await verifyAnyToken(token);
    req.user = decoded;

    const incomingSessionId = req.headers['x-session-id'] || decoded.sessionId || null;
    const incomingDeviceId = req.headers['x-device-id'] || decoded.deviceId || null;
    req.sessionId = incomingSessionId;
    req.deviceId = incomingDeviceId;

    const uidForLookup = decoded.uid || decoded.id;
    const emailLowerForLookup = (decoded.email || '').toLowerCase().trim();
    const cacheKeyUid = uidForLookup ? String(uidForLookup) : emailLowerForLookup;
    const cachedAuthState = cacheKeyUid ? authUserStateCache.get(cacheKeyUid) : null;
    const useCachedFs = Boolean(cachedAuthState && cachedAuthState.expiresAt > Date.now());
    const fsDb = getFirestore();

    // Refresh user role, status & candidateId directly from Firestore `users` collection
    let userDoc = await resolveUserFromDbOrFirestore(decoded);
    let userVerifiedMissingInFirestore = false;
    if (fsDb && !useCachedFs && (uidForLookup || userDoc?.uid)) {
      try {
        const targetFsUid = String(userDoc?.uid || uidForLookup);
        let snap = await Promise.race([
          fsDb.collection('users').doc(targetFsUid).get(),
          new Promise((resolve) => setTimeout(() => resolve(null), 450)),
        ]);
        if (snap && !snap.exists && emailLowerForLookup) {
          const emailQuery = await Promise.race([
            fsDb.collection('users').where('email', '==', emailLowerForLookup).limit(1).get(),
            new Promise((resolve) => setTimeout(() => resolve(null), 450)),
          ]);
          if (emailQuery && !emailQuery.empty) {
            snap = emailQuery.docs[0];
          } else if (emailQuery && emailQuery.empty) {
            userVerifiedMissingInFirestore = true;
          }
        } else if (snap && !snap.exists && !emailLowerForLookup) {
          userVerifiedMissingInFirestore = true;
        }
        if (snap && snap.exists) {
          const fsData = snap.data() || {};
          const localTime = userDoc?.updatedAt ? new Date(userDoc.updatedAt).getTime() : 0;
          const remoteTime = fsData.updatedAt ? new Date(fsData.updatedAt).getTime() : 0;
          if (!userDoc || remoteTime > localTime + 500) {
            userDoc = { ...(userDoc || {}), id: snap.id, ...fsData };
            db.hydrateDoc('users', userDoc.id || userDoc.uid || targetFsUid, userDoc);
          }
        } else if (userVerifiedMissingInFirestore) {
          // User was deleted directly in Firestore (e.g., via Admin or Firebase Console): evict stale local cache immediately
          db.rollbackDoc('users', targetFsUid);
          if (userDoc?.id) db.rollbackDoc('users', userDoc.id);
          userDoc = null;
        }
        if (cacheKeyUid) {
          authUserStateCache.set(cacheKeyUid, { expiresAt: Date.now() + AUTH_STATE_TTL_MS });
        }
      } catch (_) {}
    }

    if (userDoc && fsDb && !useCachedFs) {
      // Check deletedAccounts tombstone collection if user somehow persisted
      const deletedMatch = db.findOne(
        'deletedAccounts',
        d => d && ((userDoc.uid && d.uid === userDoc.uid) || (userDoc.email && d.email?.toLowerCase() === userDoc.email.toLowerCase()))
      );
      if (deletedMatch) {
        db.rollbackDoc('users', userDoc.uid || userDoc.id);
        userDoc = null;
      }
    }

    const isStatelessNoFirestore = Boolean(process.env.VERCEL && !fsDb);

    if (!userDoc) {
      if (isStatelessNoFirestore) {
        req.user.uid = decoded.uid || req.user.uid;
        req.user.id = decoded.uid || req.user.id;
        req.user.role = decoded.role || req.user.role || 'Candidate';
        req.user.status = 'Active';
        req.user.accountStatus = 'active';
        req.user.activeSessionId = incomingSessionId || decoded.sessionId || null;
        req.user.candidateId = decoded.candidateId || req.user.candidateId || null;
        req.user.email = decoded.email || req.user.email || '';
        return next();
      }
      // If verified user record was completely deleted from DB & Firestore, deny access immediately
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_DEACTIVATED',
        message: 'Your AIICQB account has been deactivated or removed by the administrator. You have been logged out. Please contact the AIICQB support team for assistance.',
      });
    }

    const userStatusLower = String(userDoc.status || userDoc.accountStatus || 'Active').toLowerCase();
    const accountStatusLower = String(userDoc.accountStatus || userDoc.status || 'active').toLowerCase();
    if (['suspended', 'deactivated', 'deleted', 'inactive', 'disabled'].includes(userStatusLower) || ['suspended', 'deactivated', 'deleted'].includes(accountStatusLower)) {
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_DEACTIVATED',
        message: 'Your AIICQB account has been deactivated or removed by the administrator. You have been logged out. Please contact the AIICQB support team for assistance.',
      });
    }

    // Single-Active-Session Validation:
    // If the account has a newer active session ID stored in DB/Firestore, immediately invalidate older device requests.
    // On stateless serverless without Firestore Admin SDK, avoid comparing against stale build-time JSON from another container.
    if (!isStatelessNoFirestore) {
      if (userDoc.activeSessionId) {
        if (!incomingSessionId || incomingSessionId !== userDoc.activeSessionId) {
          return res.status(401).json({
            success: false,
            code: 'SESSION_REPLACED',
            activeDevice: userDoc.activeDeviceInfo || 'Another Device',
            message: 'Your account has been logged in on another device. For security reasons, this session has been logged out.',
          });
        }
      } else if (userDoc.sessionRevokedAt && incomingSessionId) {
        return res.status(401).json({
          success: false,
          code: 'SESSION_REPLACED',
          message: 'Your session has been logged out for security reasons. Please log in again.',
        });
      }
    }

    req.user.uid = userDoc.uid || req.user.uid;
    req.user.id = userDoc.uid || userDoc.id || req.user.id;
    req.user.fullName = userDoc.fullName || req.user.fullName;
    req.user.role = userDoc.role || req.user.role;
    req.user.status = userDoc.status || 'Active';
    req.user.accountStatus = userDoc.accountStatus || 'active';
    req.user.activeSessionId = userDoc.activeSessionId || null;
    req.user.activeDeviceInfo = userDoc.activeDeviceInfo || null;
    req.user.candidateId = userDoc.candidateId || req.user.candidateId;
    req.user.email = userDoc.email || req.user.email;

    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Session expired. Please log in again.', code: 'TOKEN_EXPIRED' });
    }
    return res.status(401).json({ success: false, message: 'Invalid authentication token. Please log in again.', code: 'TOKEN_INVALID' });
  }
}

/**
 * Optional authentication middleware for guest enrollments and public checkouts.
 * If user has valid token, attaches decoded user. If not, attaches guest candidate profile.
 */
export async function optionalAuthenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  const guestUser = {
    uid: 'guest_' + Date.now(),
    fullName: 'Candidate',
    email: 'guest@aiicqb.org',
    role: 'Candidate',
    candidateId: null,
  };

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    req.user = guestUser;
    return next();
  }

  const token = authHeader.split(' ')[1];
  if (!token || token === 'undefined' || token === 'null') {
    req.user = guestUser;
    return next();
  }

  try {
    const decoded = await verifyAnyToken(token);
    req.user = decoded;

    const userDoc = await resolveUserFromDbOrFirestore(decoded);
    if (userDoc) {
      req.user.uid = userDoc.uid || req.user.uid;
      req.user.id = userDoc.uid || userDoc.id || req.user.id;
      req.user.fullName = userDoc.fullName || req.user.fullName;
      req.user.role = userDoc.role || req.user.role;
      req.user.status = userDoc.status || 'Active';
      req.user.candidateId = userDoc.candidateId || req.user.candidateId;
      req.user.email = userDoc.email || req.user.email;
    }
    next();
  } catch (err) {
    req.user = guestUser;
    next();
  }
}

export function requireRole(allowedRoles = []) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    const userRole = (req.user.role || 'Candidate').toString().trim();
    const norm = (s) => (s || '').toString().trim().toLowerCase();
    // Super Admin and Admin always possess full global permissions (strictly sourced from database user record)
    if (
      norm(userRole) === 'super admin' ||
      norm(userRole) === 'admin' ||
      norm(userRole) === 'super_admin' ||
      allowedRoles.some(r => norm(r) === norm(userRole))
    ) {
      return next();
    }

    return res.status(403).json({
      success: false,
      message: `Forbidden: Access restricted. Role '${userRole}' does not have required permissions.`,
    });
  };
}

export function requireAdmin(req, res, next) {
  const adminRoles = [
    'Super Admin',
    'Admin',
    'Membership Manager',
    'Certification Manager',
    'Exam Controller',
    'Evaluator',
    'Partner Manager',
    'Finance Admin',
    'Support Admin',
    'Corporate Manager',
  ];
  return requireRole(adminRoles)(req, res, next);
}

export function requireCandidate(req, res, next) {
  return requireRole(['Candidate', 'Super Admin'])(req, res, next);
}

export function logAudit(req, action, module, details) {
  try {
    db.addDoc('auditLogs', {
      userId: req.user ? req.user.uid : 'system',
      userEmail: req.user ? req.user.email : 'system',
      userRole: req.user ? req.user.role : 'System',
      action,
      module,
      details,
      ipAddress: req.ip || req.connection?.remoteAddress || req.socket?.remoteAddress || '127.0.0.1',
      timestamp: new Date().toISOString(),
    });
  } catch (e) {
    console.error('Audit log failed:', e);
  }
}

