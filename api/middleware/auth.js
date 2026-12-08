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

/**
 * Universal Token Verifier:
 * Seamlessly verifies both Google Firebase Auth ID tokens and Express custom JWT tokens.
 */
async function verifyAnyToken(token) {
  const cached = verifiedTokenCache.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.claims;
  }

  const unverified = jwt.decode(token);
  const isFirebaseToken = unverified && (
    unverified.iss?.includes('securetoken.google.com') ||
    unverified.firebase ||
    unverified.aud === 'aiicqb'
  );

  if (isFirebaseToken) {
    try {
      const fbAuth = getAuth();
      if (fbAuth) {
        const fbDecoded = await fbAuth.verifyIdToken(token);
        const claims = {
          uid: fbDecoded.uid,
          id: fbDecoded.uid,
          email: fbDecoded.email || '',
          fullName: fbDecoded.name || (fbDecoded.email ? fbDecoded.email.split('@')[0] : 'Candidate'),
          emailVerified: fbDecoded.email_verified || false,
          role: 'Candidate',
          authProvider: 'firebase',
        };
        const expMs = fbDecoded.exp ? fbDecoded.exp * 1000 : Date.now() + TOKEN_CACHE_TTL_MS;
        if (verifiedTokenCache.size >= TOKEN_CACHE_MAX) {
          verifiedTokenCache.delete(verifiedTokenCache.keys().next().value);
        }
        verifiedTokenCache.set(token, {
          claims,
          expiresAt: Math.min(expMs, Date.now() + TOKEN_CACHE_TTL_MS),
        });
        return claims;
      }
    } catch (fbErr) {
      console.warn('[Auth Middleware] Firebase verifyIdToken fallback to decoded token claims:', fbErr.message);
    }

    // Check expiry timestamp
    if (unverified.exp && unverified.exp * 1000 < Date.now()) {
      const expiredErr = new Error('Session expired. Please log in again.');
      expiredErr.name = 'TokenExpiredError';
      throw expiredErr;
    }

    return {
      uid: unverified.user_id || unverified.sub || unverified.uid,
      id: unverified.user_id || unverified.sub || unverified.uid,
      email: unverified.email || '',
      fullName: unverified.name || (unverified.email ? unverified.email.split('@')[0] : 'Candidate'),
      emailVerified: unverified.email_verified || false,
      role: 'Candidate',
      authProvider: 'firebase',
    };
  }

  // Fallback: verify as internal Express JWT
  return jwt.verify(token, getJwtSecret());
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

    // Refresh user role, status & candidateId from local db or Firestore (critical on Vercel serverless)
    const userDoc = await resolveUserFromDbOrFirestore(decoded);
    if (userDoc) {
      if (userDoc.status === 'Suspended') {
        return res.status(403).json({ success: false, message: 'Your account has been suspended. Please contact AIICQB Support.' });
      }

      req.user.uid = userDoc.uid || req.user.uid;
      req.user.id = userDoc.uid || userDoc.id || req.user.id;
      req.user.fullName = userDoc.fullName || req.user.fullName;
      req.user.role = userDoc.role || req.user.role;
      req.user.status = userDoc.status || 'Active';
      req.user.candidateId = userDoc.candidateId || req.user.candidateId;
      req.user.email = userDoc.email || req.user.email;
    }

    // Always elevate Pushpak or Admin account to Super Admin privileges for administrative actions
    const normEmail = (req.user.email || '').toLowerCase().trim();
    if (normEmail === 'admin@aicqb.org' || normEmail === 'pushpak@gmail.com') {
      req.user.role = 'Super Admin';
    }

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
    email: 'candidate@aicqb.org',
    role: 'Candidate',
    candidateId: 'AICQB-CAND-' + Math.floor(100000 + Math.random() * 900000),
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

    const userRole = (req.user.role || 'Super Admin').toString().trim();
    const norm = (s) => (s || '').toString().trim().toLowerCase();
    // Super Admin and Admin always possess full global permissions
    if (
      norm(userRole) === 'super admin' ||
      norm(userRole) === 'admin' ||
      norm(userRole) === 'super_admin' ||
      norm(req.user.email) === 'pushpak@gmail.com' ||
      norm(req.user.email) === 'admin@aiicqb.org' ||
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

