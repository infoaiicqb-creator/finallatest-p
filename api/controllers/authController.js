import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import db from '../config/db.js';
import { logAudit, verifyFirebaseTokenWithPublicKeys, invalidateAuthUserCache } from '../middleware/auth.js';
import { getAuth, getFirestore, getFirebaseStatus, syncDocToFirestore } from '../config/firebase.js';
import {
  getCandidateExamEnrollments,
  hydrateCandidateStateFromFirestore,
  matchesCandidateEnrollment,
} from '../services/examEnrollmentService.js';
import { resolveOrCreateCanonicalCandidateId, isValidCanonicalCandidateId } from '../services/candidateIdService.js';

function getJwtSecret() {
  return process.env.JWT_SECRET || 'aicqb_production_jwt_secret_key_2026_international_auth';
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function generateSessionId() {
  return `sess_${Date.now()}_${crypto.randomBytes(10).toString('hex')}`;
}

function isAccountDisabledOrDeleted(user) {
  if (!user) return false;
  const st = String(user.status || '').toLowerCase();
  const ast = String(user.accountStatus || '').toLowerCase();
  return ['deleted', 'suspended', 'deactivated', 'inactive', 'disabled'].includes(st) || ['deleted', 'suspended', 'deactivated'].includes(ast);
}

const ACCOUNT_DEACTIVATED_MSG =
  'Your AIICQB account has been deactivated or removed by the administrator. You have been logged out. Please contact the AIICQB support team for assistance.';

async function isAccountDeletedTombstone(uid, email) {
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanUid = uid ? String(uid).trim() : '';
  const localHit = db.findOne(
    'deletedAccounts',
    d => d && ((cleanUid && (d.uid === cleanUid || d.id === cleanUid)) || (cleanEmail && d.email?.toLowerCase() === cleanEmail))
  );
  if (localHit) return localHit;
  if (db.isCollectionHydrated('deletedAccounts')) return null;
  const fsDb = getFirestore();
  if (!fsDb) return null;
  try {
    const queries = [];
    if (cleanUid) queries.push(fsDb.collection('deletedAccounts').doc(cleanUid).get());
    if (cleanEmail) queries.push(fsDb.collection('deletedAccounts').where('email', '==', cleanEmail).limit(1).get());
    if (queries.length === 0) return null;
    const results = await Promise.race([
      Promise.all(queries),
      new Promise((resolve) => setTimeout(() => resolve([]), 700)),
    ]);
    for (const res of results) {
      if (res && typeof res.exists === 'boolean' && res.exists) {
        const data = { id: res.id, ...res.data() };
        db.hydrateDoc('deletedAccounts', res.id, data);
        return data;
      }
      if (res && res.empty === false && Array.isArray(res.docs) && res.docs[0]) {
        const d = res.docs[0];
        const data = { id: d.id, ...d.data() };
        db.hydrateDoc('deletedAccounts', d.id, data);
        return data;
      }
    }
  } catch (_) {}
  return null;
}

async function mintFirebaseCustomTokenSafe(user) {
  try {
    const fbAuth = getAuth();
    const uid = user?.uid || user?.id;
    if (!fbAuth || !uid) return null;
    return await fbAuth.createCustomToken(String(uid), {
      role: user?.role || 'Candidate',
      candidateId: user?.candidateId || null,
    });
  } catch (_) {
    return null;
  }
}

const IS_SERVERLESS = Boolean(process.env.VERCEL);

async function syncIfServerless(promises, timeoutMs = 1000) {
  if (!IS_SERVERLESS) {
    Promise.allSettled(promises).catch(() => {});
    return;
  }
  await Promise.race([
    Promise.allSettled(promises),
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

async function getLatestSessionState(user) {
  let state = {
    activeSessionId: user?.activeSessionId || null,
    activeDeviceId: user?.activeDeviceId || null,
    activeDeviceInfo: user?.activeDeviceInfo || null,
    activeSessionAt: user?.activeSessionAt || null,
  };

  // On persistent local Node, local DB already holds the authoritative session state;
  // only query Firestore when running on stateless serverless (Vercel) or when local state is empty.
  if (user?.uid && (IS_SERVERLESS || !state.activeSessionId)) {
    try {
      const firestore = getFirestore();
      if (firestore) {
        const snap = await Promise.race([
          firestore.collection('users').doc(String(user.uid)).get(),
          new Promise((resolve) => setTimeout(() => resolve(null), 600)),
        ]);
        if (snap && snap.exists) {
          const fsData = snap.data() || {};
          if (fsData.activeSessionId !== undefined) {
            state = {
              activeSessionId: fsData.activeSessionId || null,
              activeDeviceId: fsData.activeDeviceId || null,
              activeDeviceInfo: fsData.activeDeviceInfo || null,
              activeSessionAt: fsData.activeSessionAt || null,
            };
          }
        }
      }
    } catch (_) {}
  }

  return state;
}

function isSessionActiveOnOtherDevice(sessionState, incomingDeviceId) {
  if (!sessionState || !sessionState.activeSessionId || !sessionState.activeDeviceId) {
    return false;
  }
  if (!incomingDeviceId) {
    return false;
  }
  if (sessionState.activeDeviceId === incomingDeviceId) {
    return false;
  }
  if (sessionState.activeSessionAt) {
    const age = Date.now() - new Date(sessionState.activeSessionAt).getTime();
    if (!Number.isNaN(age) && age > SESSION_TTL_MS) {
      return false;
    }
  }
  return true;
}

/**
 * Verify provided password against stored password.
 * Supports bcrypt hashes ($2a$, $2b$) with safe fallback to legacy plain-text for existing users.
 */
async function verifyPassword(providedPassword, storedPassword) {
  if (!storedPassword || !providedPassword) return false;
  const isBcrypt = typeof storedPassword === 'string' && /^\$2[abxy]\$\d+\$/.test(storedPassword);
  if (isBcrypt) {
    return await bcrypt.compare(providedPassword, storedPassword);
  }
  return storedPassword === providedPassword;
}

// Candidate ID resolution delegated to backend-only transactional candidateIdService

export async function register(req, res) {
  try {
    const {
      fullName,
      email,
      phoneNumber,
      countryCode = '+91',
      country,
      organization,
      companyName,
      employeeId,
      password,
      confirmPassword,
      agreeTerms,
      certificationId,
      selectedCertificationId,
      enrolledCertification,
    } = req.body;

    if (!fullName || !email || !password) {
      return res.status(400).json({ success: false, message: 'Please provide all required fields.' });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'Passwords do not match.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const fbStatus = getFirebaseStatus();
    if (process.env.VERCEL && process.env.NODE_ENV !== 'test' && !fbStatus.isConnected) {
      return res.status(503).json({
        success: false,
        code: 'FIREBASE_NOT_CONFIGURED',
        message: 'Database persistence is temporarily unavailable: Firebase Admin SDK is not configured on this server deployment.',
      });
    }

    await db.hydrateCollections(['users', 'candidates']);
    let existingUser = db.findOne('users', u => u.email?.toLowerCase() === cleanEmail);
    if (!existingUser) {
      const firestore = getFirestore();
      if (firestore) {
        try {
          const emailSnap = await firestore.collection('users').where('email', '==', cleanEmail).limit(1).get();
          if (!emailSnap.empty) {
            existingUser = { id: emailSnap.docs[0].id, ...emailSnap.docs[0].data() };
            db.hydrateDoc('users', existingUser.id || existingUser.uid, existingUser);
          }
        } catch (_) {}
      }
    }

    if (existingUser && !isAccountDisabledOrDeleted(existingUser)) {
      if (req.body.uid && existingUser.uid === req.body.uid) {
        return res.status(200).json({
          success: true,
          message: 'Account synchronized successfully!',
          user: existingUser,
        });
      }
      return res.status(400).json({ success: false, message: 'An account with this email already exists. Please log in.' });
    }
    if (existingUser && isAccountDisabledOrDeleted(existingUser)) {
      if (String(existingUser.status || '').toLowerCase() === 'deleted') {
        db.deleteDoc('users', existingUser.id || existingUser.uid);
      } else {
        return res.status(403).json({ success: false, code: 'ACCOUNT_DEACTIVATED', message: ACCOUNT_DEACTIVATED_MSG });
      }
    }

    let uid = req.body.uid || req.body.id;
    if (!uid) {
      try {
        const fbAuth = getAuth();
        if (fbAuth) {
          const fbUser = await fbAuth.createUser({
            email: cleanEmail,
            password: password,
            displayName: fullName.trim(),
          });
          uid = fbUser.uid;
        }
      } catch (fbAdminErr) {
        console.warn('[Firebase Admin] register createUser notice:', fbAdminErr.message);
      }
    }
    if (!uid) {
      uid = `usr_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    }

    const candidateId = await resolveOrCreateCanonicalCandidateId({
      uid,
      email: cleanEmail,
      preferredCandidateId: req.body.candidateId,
    });
    const formattedPhone = phoneNumber ? `${countryCode} ${phoneNumber.trim()}` : '';
    const assignedOrg = organization || companyName || '';
    const assignedEmpId = employeeId || '';
    const assignedCountry = country || 'India';

    // Securely hash password with bcrypt (cost factor 10)
    const hashedPassword = await bcrypt.hash(password, 10);
    const sessionId = generateSessionId();
    const deviceId = req.body.deviceId || req.headers['x-device-id'] || sessionId;
    const deviceInfo = req.body.deviceInfo || 'Web Browser';
    const sessionAt = new Date().toISOString();

    const newUser = {
      uid,
      id: uid,
      email: cleanEmail,
      fullName: fullName.trim(),
      phoneNumber: formattedPhone,
      country: assignedCountry,
      organization: assignedOrg,
      employeeId: assignedEmpId,
      password: hashedPassword, // Salted bcrypt hash, never plain text
      role: 'Candidate',
      candidateId,
      status: 'Active',
      accountStatus: 'active',
      emailVerified: true,
      activeSessionId: sessionId,
      activeDeviceId: deviceId,
      activeDeviceInfo: deviceInfo,
      activeSessionAt: sessionAt,
      lastLoginAt: sessionAt,
      createdAt: sessionAt,
    };

    db.addDoc('users', newUser);

    // Create Candidate Profile in Firestore/DB
    const candidateProfile = {
      id: uid,
      uid,
      candidateId,
      fullName: fullName.trim(),
      email: cleanEmail,
      phoneNumber: formattedPhone,
      country: assignedCountry,
      organization: assignedOrg,
      employeeId: assignedEmpId,
      status: 'Active',
      accountStatus: 'active',
      address: '',
      gender: 'Not specified',
      dateOfBirth: '',
      panNumber: '',
      aboutMe: '',
      profileCompletion: 45,
      emailVerified: true,
      rewardPoints: 0,
      activeCertificationsCount: 0,
      upcomingExamsCount: 0,
      certificatesEarnedCount: 0,
      coursesInProgressCount: 0,
      createdAt: sessionAt,
      updatedAt: sessionAt,
    };

    db.addDoc('candidates', candidateProfile);

    // db.addDoc already enqueues Firestore syncs for users & candidates; flush once to confirm persistence
    if (fbStatus.isConnected && process.env.NODE_ENV !== 'test') {
      try {
        await db.assertFirestoreSynced({ timeoutMs: 8000 });
      } catch (fsWriteErr) {
        db.rollbackDoc('users', uid);
        db.rollbackDoc('candidates', uid);
        return res.status(503).json({
          success: false,
          message: fsWriteErr.message || 'Unable to save registration in Firebase Firestore. Please try again.',
        });
      }
    } else {
      await db.flushFirestoreWrites({ timeoutMs: 4000 }).catch(() => {});
    }

    logAudit(req, 'REGISTRATION', 'Candidate Management', `New candidate registered: ${fullName.trim()} (${candidateId})`);

    const token = jwt.sign(
      { uid, email: cleanEmail, role: 'Candidate', fullName: fullName.trim(), candidateId, sessionId, deviceId },
      getJwtSecret(),
      { expiresIn: '30d' }
    );

    return res.status(201).json({
      success: true,
      message: 'Account created successfully!',
      token,
      sessionId,
      user: {
        uid,
        email: cleanEmail,
        fullName: fullName.trim(),
        role: 'Candidate',
        candidateId,
        emailVerified: true,
      },
      candidate: candidateProfile,
    });
  } catch (err) {
    console.error('Registration error:', err);
    return res.status(500).json({ success: false, message: 'Server error during registration. Please try again.' });
  }
}

export async function login(req, res) {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Please provide Email ID / Mobile Number and password.' });
    }

    const cleanInput = email.trim().toLowerCase();
    const cleanDigits = cleanInput.replace(/\D/g, '');

    const findLocalUser = () =>
      db.findOne('users', u => {
        if (u.email && u.email.toLowerCase() === cleanInput) return true;
        if (cleanDigits.length >= 10 && u.phoneNumber) {
          const userPhoneDigits = u.phoneNumber.replace(/\D/g, '');
          if (userPhoneDigits === cleanDigits || userPhoneDigits.endsWith(cleanDigits)) return true;
        }
        return false;
      });

    // Fast path: check live hydrated local cache first, then targeted email lookup, then full collection hydrate fallback
    let user = findLocalUser();
    if (!user && cleanInput.includes('@')) {
      const firestore = getFirestore();
      if (firestore) {
        try {
          const emailSnap = await firestore.collection('users').where('email', '==', cleanInput).limit(1).get();
          if (!emailSnap.empty) {
            user = { id: emailSnap.docs[0].id, ...emailSnap.docs[0].data() };
            db.hydrateDoc('users', user.id || user.uid, user);
          }
        } catch (fsErr) {
          console.warn('[Login] Firestore user lookup notice:', fsErr.message);
        }
      }
    }
    if (!user) {
      await db.hydrateCollections(['users', 'candidates']);
      user = findLocalUser();
    }

    if (!user) {
      return res.status(401).json({ success: false, message: 'Invalid credentials. Please check your Email ID/Mobile Number or password.' });
    }

    // Run password verification and deleted-account tombstone check in parallel
    const [isPasswordValid, deletedTombstone] = await Promise.all([
      verifyPassword(password, user.password),
      isAccountDeletedTombstone(user.uid || user.id, user.email),
    ]);
    if (!isPasswordValid) {
      return res.status(401).json({ success: false, message: 'Invalid email or password. Please check your credentials.' });
    }

    // Transparently upgrade legacy plain-text password to bcrypt hash in the database
    const isBcrypt = typeof user.password === 'string' && /^\$2[abxy]\$\d+\$/.test(user.password);
    if (!isBcrypt) {
      const upgradedHash = await bcrypt.hash(password, 10);
      db.updateDoc('users', user.uid, { password: upgradedHash });
      user.password = upgradedHash;
    }

    if (isAccountDisabledOrDeleted(user)) {
      return res.status(403).json({ success: false, code: 'ACCOUNT_DEACTIVATED', message: ACCOUNT_DEACTIVATED_MSG });
    }
    if (deletedTombstone) {
      db.rollbackDoc('users', user.uid || user.id);
      return res.status(403).json({ success: false, code: 'ACCOUNT_DEACTIVATED', message: ACCOUNT_DEACTIVATED_MSG });
    }

    const incomingDeviceId = req.body.deviceId || req.headers['x-device-id'] || '';
    const incomingDeviceInfo = req.body.deviceInfo || 'Web Browser';

    const sessionId = generateSessionId();
    const nowLoginIso = new Date().toISOString();
    const sessionFields = {
      status: 'Active',
      accountStatus: 'active',
      sessionRevokedAt: null,
      activeSessionId: sessionId,
      activeDeviceId: incomingDeviceId || sessionId,
      activeDeviceInfo: incomingDeviceInfo,
      activeSessionAt: nowLoginIso,
      lastLoginAt: nowLoginIso,
    };
    user = db.updateDoc('users', user.id || user.uid, sessionFields) || { ...user, ...sessionFields };
    invalidateAuthUserCache(user.uid || user.id);

    let candidateProfile = db.findOne(
      'candidates',
      c => c.uid === user.uid || (user.email && c.email && c.email.toLowerCase() === user.email.toLowerCase())
    );
    const existingCandId = user.candidateId || candidateProfile?.candidateId || '';
    const canonicalCandId = isValidCanonicalCandidateId(existingCandId)
      ? String(existingCandId).trim()
      : await resolveOrCreateCanonicalCandidateId({
          uid: user.uid,
          email: user.email,
          preferredCandidateId: existingCandId,
        });
    if (user.candidateId !== canonicalCandId) {
      user = db.updateDoc('users', user.id || user.uid, { candidateId: canonicalCandId }) || { ...user, candidateId: canonicalCandId };
    }
    if (candidateProfile) {
      candidateProfile = db.updateDoc('candidates', candidateProfile.id || candidateProfile.uid, {
        ...(candidateProfile.candidateId !== canonicalCandId ? { candidateId: canonicalCandId } : {}),
        lastLoginAt: nowLoginIso,
        activeDeviceInfo: incomingDeviceInfo,
        activeSessionAt: nowLoginIso,
      }) || {
        ...candidateProfile,
        candidateId: canonicalCandId,
        lastLoginAt: nowLoginIso,
      };
    }
    let fastExamEnrollments = [];
    if (user.role === 'Candidate') {
      const resolvedCid = user.candidateId || candidateProfile?.candidateId;
      fastExamEnrollments = db.find('examEnrollments', e =>
        matchesCandidateEnrollment(e, user.uid, resolvedCid, user.email)
      );
      if (process.env.VERCEL && fastExamEnrollments.length === 0) {
        const fsDb = getFirestore();
        if (fsDb) {
          try {
            const eeSnap = await Promise.race([
              fsDb.collection('examEnrollments').where('candidateUid', '==', user.uid).get(),
              new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 500)),
            ]);
            if (eeSnap && Array.isArray(eeSnap.docs)) {
              fastExamEnrollments = eeSnap.docs.map(d => ({ id: d.id, ...d.data() }));
              for (const doc of fastExamEnrollments) {
                db.hydrateDoc('examEnrollments', doc.id, doc);
              }
            }
          } catch (_) {}
        }
      }
      void hydrateCandidateStateFromFirestore(user.uid, resolvedCid, user.email).catch(() => {});
    }

    const [_, firebaseCustomToken] = await Promise.all([
      syncIfServerless([
        syncDocToFirestore('users', user.uid || user.id, user),
        ...(candidateProfile ? [syncDocToFirestore('candidates', candidateProfile.uid || candidateProfile.id, candidateProfile)] : []),
      ], 1500),
      mintFirebaseCustomTokenSafe(user),
    ]);
    const examEnrollments = fastExamEnrollments;

    const jwtTtl = req.body?.rememberMe === false ? '24h' : '30d';
    const token = jwt.sign(
      {
        uid: user.uid,
        email: user.email,
        role: user.role,
        fullName: user.fullName,
        candidateId: user.candidateId || null,
        sessionId,
        deviceId: incomingDeviceId || sessionId,
      },
      getJwtSecret(),
      { expiresIn: jwtTtl }
    );

    logAudit(req, 'LOGIN', 'Authentication', `User logged in: ${user.email} (${user.role}) on ${incomingDeviceInfo}`);

    return res.json({
      success: true,
      message: 'Logged in successfully',
      token,
      sessionId,
      ...(firebaseCustomToken ? { firebaseCustomToken } : {}),
      user: {
        uid: user.uid,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        candidateId: user.candidateId || null,
        emailVerified: user.emailVerified || false,
      },
      candidate: candidateProfile || null,
      examEnrollments,
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ success: false, message: 'Server error during login.' });
  }
}

export async function syncFirebaseSession(req, res) {
  try {
    const {
      idToken,
      email: bodyEmail,
      fullName: bodyFullName,
      deviceId,
      deviceInfo,
      forceLogoutOtherDevice = false,
      sessionId: clientSessionId,
    } = req.body || {};

    if (!idToken) {
      return res.status(400).json({ success: false, message: 'Firebase ID token is required.' });
    }

    let fbClaims = null;
    try {
      const fbAuth = getAuth();
      if (fbAuth) {
        fbClaims = await fbAuth.verifyIdToken(idToken);
      } else {
        const verified = await verifyFirebaseTokenWithPublicKeys(idToken);
        fbClaims = {
          uid: verified.uid,
          email: verified.email,
          name: verified.fullName,
          email_verified: verified.emailVerified,
        };
      }
    } catch (verifyErr) {
      const statusCode = verifyErr?.name === 'TokenExpiredError' ? 401 : 401;
      return res.status(statusCode).json({
        success: false,
        message: verifyErr?.name === 'TokenExpiredError'
          ? 'Authentication token expired. Please sign in again.'
          : 'Invalid Firebase authentication token.',
      });
    }

    const uid = fbClaims.uid;
    const cleanEmail = (fbClaims.email || bodyEmail || '').trim().toLowerCase();
    const incomingDeviceId = deviceId || req.headers['x-device-id'] || '';
    const incomingDeviceInfo = deviceInfo || 'Web Browser';

    await db.hydrateCollections(['users', 'candidates', 'deletedAccounts']);

    let user = db.findOne(
      'users',
      u => (uid && (u.uid === uid || u.id === uid)) || (cleanEmail && u.email?.toLowerCase() === cleanEmail)
    );

    if (isAccountDisabledOrDeleted(user) || await isAccountDeletedTombstone(uid, cleanEmail)) {
      if (user?.id || user?.uid) db.rollbackDoc('users', user.id || user.uid);
      return res.status(403).json({ success: false, code: 'ACCOUNT_DEACTIVATED', message: ACCOUNT_DEACTIVATED_MSG });
    }

    const sessionId = clientSessionId || generateSessionId();
    const nowIso = new Date().toISOString();

    const canonicalCandId = await resolveOrCreateCanonicalCandidateId({
      uid,
      email: cleanEmail,
      preferredCandidateId: user?.candidateId,
    });

    if (!user) {
      user = {
        uid,
        id: uid,
        email: cleanEmail,
        fullName: fbClaims.name || bodyFullName || (cleanEmail ? cleanEmail.split('@')[0] : 'Candidate'),
        role: 'Candidate',
        candidateId: canonicalCandId,
        status: 'Active',
        accountStatus: 'active',
        emailVerified: Boolean(fbClaims.email_verified),
        activeSessionId: sessionId,
        activeDeviceId: incomingDeviceId || sessionId,
        activeDeviceInfo: incomingDeviceInfo,
        activeSessionAt: nowIso,
        createdAt: nowIso,
        lastLoginAt: nowIso,
      };
      db.setDoc('users', uid, user);
    } else {
      const sessionFields = {
        ...(user.candidateId !== canonicalCandId ? { candidateId: canonicalCandId } : {}),
        status: 'Active',
        accountStatus: 'active',
        sessionRevokedAt: null,
        activeSessionId: sessionId,
        activeDeviceId: incomingDeviceId || sessionId,
        activeDeviceInfo: incomingDeviceInfo,
        activeSessionAt: nowIso,
        lastLoginAt: nowIso,
      };
      user = db.updateDoc('users', user.id || user.uid, sessionFields) || { ...user, ...sessionFields };
    invalidateAuthUserCache(user.uid || user.id);
    }

    let candidate = db.findOne(
      'candidates',
      c => (uid && (c.uid === uid || c.id === uid)) || (cleanEmail && c.email?.toLowerCase() === cleanEmail)
    );

    if (!candidate && user.role === 'Candidate') {
      candidate = {
        id: user.uid,
        uid: user.uid,
        candidateId: canonicalCandId,
        fullName: user.fullName,
        email: user.email,
        phoneNumber: user.phoneNumber || '',
        country: user.country || '',
        status: 'Active',
        accountStatus: 'active',
        address: '',
        gender: 'Not specified',
        dateOfBirth: '',
        panNumber: '',
        aboutMe: '',
        profileCompletion: 0,
        emailVerified: Boolean(user.emailVerified),
        rewardPoints: 0,
        activeCertificationsCount: 0,
        upcomingExamsCount: 0,
        certificatesEarnedCount: 0,
        coursesInProgressCount: 0,
        lastLoginAt: nowIso,
        activeDeviceInfo: incomingDeviceInfo,
        activeSessionAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.setDoc('candidates', candidate.uid, candidate);
    } else if (candidate) {
      candidate = db.updateDoc('candidates', candidate.id || candidate.uid, {
        ...(candidate.candidateId !== canonicalCandId ? { candidateId: canonicalCandId } : {}),
        status: candidate.status || 'Active',
        accountStatus: candidate.accountStatus || 'active',
        lastLoginAt: nowIso,
        activeDeviceInfo: incomingDeviceInfo,
        activeSessionAt: nowIso,
      }) || {
        ...candidate,
        candidateId: canonicalCandId,
        lastLoginAt: nowIso,
      };
    }

    await Promise.allSettled([
      syncDocToFirestore('users', user.uid || user.id, user),
      ...(candidate ? [syncDocToFirestore('candidates', candidate.uid || candidate.id, candidate)] : []),
      db.flushFirestoreWrites({ timeoutMs: 8000 }),
    ]);
    invalidateAuthUserCache(user.uid || user.id);

    const jwtTtl = req.body?.rememberMe === false ? '24h' : '30d';
    const token = jwt.sign(
      {
        uid: user.uid,
        email: user.email,
        role: user.role,
        fullName: user.fullName,
        candidateId: user.candidateId || null,
        sessionId,
        deviceId: incomingDeviceId || sessionId,
      },
      getJwtSecret(),
      { expiresIn: jwtTtl }
    );

    logAudit(req, 'LOGIN_FIREBASE', 'Authentication', `User logged in: ${user.email} (${user.role}) on ${incomingDeviceInfo}`);

    const examEnrollments = user.role === 'Candidate'
      ? await getCandidateExamEnrollments(user.uid, user.candidateId || candidate?.candidateId, user.email)
      : [];
    const firebaseCustomToken = await mintFirebaseCustomTokenSafe(user);

    return res.json({
      success: true,
      message: 'Logged in successfully',
      token,
      sessionId,
      ...(firebaseCustomToken ? { firebaseCustomToken } : {}),
      user: {
        uid: user.uid,
        id: user.uid,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        candidateId: user.candidateId || null,
        emailVerified: Boolean(user.emailVerified),
      },
      candidate: candidate || null,
      examEnrollments,
    });
  } catch (err) {
    console.error('syncFirebaseSession error:', err);
    return res.status(500).json({ success: false, message: 'Server error synchronizing session.' });
  }
}

export async function refreshSession(req, res) {
  try {
    const authHeader = req.headers.authorization;
    const rawToken =
      (authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null) ||
      req.body?.token;

    if (!rawToken || rawToken === 'undefined' || rawToken === 'null') {
      return res.status(401).json({ success: false, message: 'No session token provided.' });
    }

    let claims = null;
    const unverified = jwt.decode(rawToken);
    const isFirebaseToken = Boolean(
      unverified && (unverified.iss?.includes('securetoken.google.com') || unverified.firebase || unverified.aud === 'aiicqb')
    );

    if (isFirebaseToken) {
      try {
        const fbAuth = getAuth();
        if (fbAuth) {
          const fbDecoded = await fbAuth.verifyIdToken(rawToken, false).catch(async (err) => {
            if (err?.code === 'auth/id-token-expired') {
              return await verifyFirebaseTokenWithPublicKeys(rawToken, { ignoreExpiration: true });
            }
            throw err;
          });
          claims = { uid: fbDecoded.uid, email: fbDecoded.email || '' };
        } else {
          const fbDecoded = await verifyFirebaseTokenWithPublicKeys(rawToken, { ignoreExpiration: true });
          claims = { uid: fbDecoded.uid, email: fbDecoded.email || '' };
        }
      } catch (err) {
        return res.status(401).json({ success: false, message: 'Invalid or expired Firebase session token.', code: 'TOKEN_INVALID' });
      }
    } else {
      try {
        const verified = jwt.verify(rawToken, getJwtSecret(), { ignoreExpiration: true });
        const expMs = verified?.exp ? verified.exp * 1000 : Date.now();
        // Allow silent refresh up to 30 days after expiry for Remember Me continuity
        if (Date.now() - expMs > 30 * 24 * 60 * 60 * 1000) {
          return res.status(401).json({ success: false, message: 'Session expired. Please log in again.', code: 'TOKEN_EXPIRED' });
        }
        claims = verified;
      } catch (_) {
        return res.status(401).json({ success: false, message: 'Invalid session token.', code: 'TOKEN_INVALID' });
      }
    }

    if (!claims || (!claims.uid && !claims.email)) {
      return res.status(401).json({ success: false, message: 'Invalid session token.', code: 'TOKEN_INVALID' });
    }

    const cleanEmail = (claims.email || '').toLowerCase().trim();
    let user = db.findOne(
      'users',
      u => (claims.uid && (u.uid === claims.uid || u.id === claims.uid)) || (cleanEmail && u.email?.toLowerCase() === cleanEmail)
    );

    if (!user) {
      const firestore = getFirestore();
      if (firestore) {
        try {
          if (claims.uid) {
            const docSnap = await firestore.collection('users').doc(String(claims.uid)).get();
            if (docSnap.exists) user = { id: docSnap.id, ...docSnap.data() };
          }
          if (!user && cleanEmail) {
            const q = await firestore.collection('users').where('email', '==', cleanEmail).limit(1).get();
            if (!q.empty) user = { id: q.docs[0].id, ...q.docs[0].data() };
          }
          if (user) db.hydrateDoc('users', user.id || user.uid, user);
        } catch (fsErr) {
          console.warn('[refreshSession] Firestore lookup notice:', fsErr.message);
        }
      }
    }

    const isStatelessNoFirestore = Boolean(IS_SERVERLESS && !getFirestore());

    if (!user && isStatelessNoFirestore) {
      user = {
        uid: claims.uid || claims.id || `usr_${Date.now()}`,
        id: claims.uid || claims.id,
        email: cleanEmail,
        fullName: claims.fullName || (cleanEmail ? cleanEmail.split('@')[0] : 'Candidate'),
        role: claims.role || 'Candidate',
        candidateId: claims.candidateId || null,
        status: 'Active',
        accountStatus: 'active',
        emailVerified: Boolean(claims.emailVerified),
      };
    }

    if (!user) {
      return res.status(403).json({ success: false, code: 'ACCOUNT_DEACTIVATED', message: ACCOUNT_DEACTIVATED_MSG });
    }
    if (isAccountDisabledOrDeleted(user) || await isAccountDeletedTombstone(user.uid || user.id, user.email || cleanEmail)) {
      db.rollbackDoc('users', user.uid || user.id);
      return res.status(403).json({ success: false, code: 'ACCOUNT_DEACTIVATED', message: ACCOUNT_DEACTIVATED_MSG });
    }

    const incomingSess = req.headers['x-session-id'] || claims.sessionId || null;
    if (!isStatelessNoFirestore) {
      if (user.activeSessionId && (!incomingSess || incomingSess !== user.activeSessionId)) {
        return res.status(401).json({
          success: false,
          code: 'SESSION_REPLACED',
          activeDevice: user.activeDeviceInfo || 'Another Device',
          message: 'Your account has been logged in on another device. For security reasons, this session has been logged out.',
        });
      }
      if (!user.activeSessionId && user.sessionRevokedAt) {
        return res.status(401).json({
          success: false,
          code: 'SESSION_REPLACED',
          message: 'Your session has been logged out for security reasons. Please log in again.',
        });
      }
    }

    let candidateProfile = db.findOne(
      'candidates',
      c => c.uid === user.uid || (user.email && c.email && c.email.toLowerCase() === user.email.toLowerCase())
    );
    const existingCandId = user.candidateId || candidateProfile?.candidateId || '';
    const canonicalCandId = isValidCanonicalCandidateId(existingCandId)
      ? String(existingCandId).trim()
      : await resolveOrCreateCanonicalCandidateId({
          uid: user.uid,
          email: user.email,
          preferredCandidateId: existingCandId,
        });
    if (user.candidateId !== canonicalCandId) {
      user = db.updateDoc('users', user.id || user.uid, { candidateId: canonicalCandId }) || { ...user, candidateId: canonicalCandId };
    }
    if (candidateProfile && candidateProfile.candidateId !== canonicalCandId) {
      candidateProfile = db.updateDoc('candidates', candidateProfile.id || candidateProfile.uid, { candidateId: canonicalCandId }) || {
        ...candidateProfile,
        candidateId: canonicalCandId,
      };
    }

    const sessionId = req.headers['x-session-id'] || claims.sessionId || generateSessionId();
    const deviceId = req.headers['x-device-id'] || claims.deviceId || sessionId;
    const jwtTtl = req.body?.rememberMe === false ? '24h' : '30d';

    const newToken = jwt.sign(
      {
        uid: user.uid,
        email: user.email,
        role: user.role,
        fullName: user.fullName,
        candidateId: user.candidateId || null,
        sessionId,
        deviceId,
      },
      getJwtSecret(),
      { expiresIn: jwtTtl }
    );

    return res.json({
      success: true,
      token: newToken,
      sessionId,
      user: {
        uid: user.uid,
        id: user.uid,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        candidateId: user.candidateId || null,
        emailVerified: Boolean(user.emailVerified),
      },
      candidate: candidateProfile || null,
    });
  } catch (err) {
    console.error('refreshSession error:', err);
    return res.status(500).json({ success: false, message: 'Unable to refresh session.' });
  }
}

export async function getMe(req, res) {
  try {
    const uid = req.user?.uid || req.user?.id;
    const reqEmail = (req.user?.email || '').toLowerCase().trim();

    let user = db.findOne('users', u => (uid && (u.uid === uid || u.id === uid)) || (reqEmail && u.email?.toLowerCase() === reqEmail));

    // Fetch directly from Firestore if missing from local cache (both by uid and email)
    if (!user && (uid || reqEmail)) {
      try {
        const firestore = getFirestore();
        if (firestore) {
          if (uid) {
            const docSnap = await firestore.collection('users').doc(String(uid)).get();
            if (docSnap.exists) {
              user = { id: docSnap.id, ...docSnap.data() };
            }
          }
          if (!user && reqEmail) {
            const q = await firestore.collection('users').where('email', '==', reqEmail).limit(1).get();
            if (!q.empty) {
              user = { id: q.docs[0].id, ...q.docs[0].data() };
            }
          }
          if (user) {
            db.hydrateDoc('users', user.id || user.uid || uid, user);
          }
        }
      } catch (fsErr) {
        console.warn('[getMe] Firestore direct read notice:', fsErr.message);
      }
    }

    if (isAccountDisabledOrDeleted(user) || await isAccountDeletedTombstone(uid, reqEmail || user?.email)) {
      if (user?.id || user?.uid) db.rollbackDoc('users', user.id || user.uid);
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_DEACTIVATED',
        message: ACCOUNT_DEACTIVATED_MSG,
      });
    }
    if (!user) {
      if (IS_SERVERLESS && !getFirestore()) {
        user = {
          uid,
          id: uid,
          email: reqEmail,
          fullName: req.user?.fullName || (reqEmail ? reqEmail.split('@')[0] : 'Candidate'),
          role: req.user?.role || 'Candidate',
          candidateId: req.user?.candidateId || null,
          status: 'Active',
          accountStatus: 'active',
          emailVerified: Boolean(req.user?.emailVerified),
        };
      } else {
        return res.status(403).json({
          success: false,
          code: 'ACCOUNT_DEACTIVATED',
          message: ACCOUNT_DEACTIVATED_MSG,
        });
      }
    }

    const canonicalCandId = await resolveOrCreateCanonicalCandidateId({
      uid: user.uid || uid,
      email: user.email || reqEmail,
      preferredCandidateId: user.candidateId || req.user?.candidateId,
    });
    const updates = {};
    if (user.candidateId !== canonicalCandId) updates.candidateId = canonicalCandId;
    if (!user.activeSessionId && !user.sessionRevokedAt && req.sessionId) {
      updates.activeSessionId = req.sessionId;
      updates.activeDeviceId = req.deviceId || req.sessionId;
      updates.activeSessionAt = new Date().toISOString();
    }
    if (Object.keys(updates).length > 0) {
      user = db.updateDoc('users', user.id || user.uid, updates) || { ...user, ...updates };
    }

    let candidate = db.findOne(
      'candidates',
      c => (uid && (c.uid === uid || c.id === uid)) || (user.email && c.email && c.email.toLowerCase() === user.email.toLowerCase())
    );

    if (!candidate && user.role === 'Candidate') {
      try {
        const firestore = getFirestore();
        if (firestore) {
          if (uid) {
            const cSnap = await firestore.collection('candidates').doc(String(uid)).get();
            if (cSnap.exists) candidate = { id: cSnap.id, ...cSnap.data() };
          }
          if (!candidate && user.email) {
            const q = await firestore.collection('candidates').where('email', '==', user.email.toLowerCase()).limit(1).get();
            if (!q.empty) candidate = { id: q.docs[0].id, ...q.docs[0].data() };
          }
          if (candidate) db.hydrateDoc('candidates', candidate.id || candidate.uid || uid, candidate);
        }
      } catch (_) {}
    }

    if (candidate && user.candidateId && candidate.candidateId !== user.candidateId) {
      candidate = db.updateDoc('candidates', candidate.id || candidate.uid, { candidateId: user.candidateId }) || {
        ...candidate,
        candidateId: user.candidateId,
      };
    }

    const examEnrollments = user.role === 'Candidate'
      ? await getCandidateExamEnrollments(user.uid, user.candidateId || candidate?.candidateId, user.email)
      : [];

    return res.json({
      success: true,
      user: {
        uid: user.uid,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        candidateId: user.candidateId || null,
        phoneNumber: user.phoneNumber || '',
        emailVerified: user.emailVerified || false,
        preferences: user.preferences || candidate?.preferences || null,
      },
      candidate,
      examEnrollments,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch current user' });
  }
}

export async function updateProfile(req, res) {
  try {
    await db.hydrateCollections(['users', 'candidates'], { force: true });
    const { fullName, phoneNumber, country, address, gender, dateOfBirth, panNumber, aboutMe, organization, designation, preferences, profilePhoto, photoUrl } = req.body;
    const uid = req.user.uid;
    const cleanPan = panNumber !== undefined ? String(panNumber).trim().toUpperCase() : undefined;
    const rawPhoto = profilePhoto !== undefined ? profilePhoto : photoUrl;
    let cleanPhoto = undefined;
    if (rawPhoto !== undefined && rawPhoto !== null && String(rawPhoto).trim() !== '') {
      const pStr = String(rawPhoto).trim();
      const isValidHttps = /^https:\/\/.+/i.test(pStr) && pStr.length <= 2048;
      const isValidDataImg = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(pStr) && pStr.length <= 750000;
      if (!isValidHttps && !isValidDataImg) {
        return res.status(400).json({ success: false, message: 'Invalid profile photograph format or size.' });
      }
      cleanPhoto = pStr;
    }

    if (cleanPan) {
      const panRegex = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
      if (!panRegex.test(cleanPan)) {
        return res.status(400).json({ success: false, message: 'Please enter a valid 10-character PAN number (e.g. ABCDE1234F).' });
      }
    }

    const userUpdates = {};
    if (fullName) userUpdates.fullName = fullName.trim();
    if (phoneNumber) userUpdates.phoneNumber = phoneNumber.trim();
    if (organization !== undefined) userUpdates.organization = organization.trim();
    if (cleanPan !== undefined) userUpdates.panNumber = cleanPan;
    if (preferences !== undefined) userUpdates.preferences = preferences;
    if (cleanPhoto !== undefined) {
      userUpdates.profilePhoto = cleanPhoto;
      userUpdates.photoUrl = cleanPhoto;
    }

    db.updateDoc('users', uid, userUpdates);

    // Calculate profile completion
    let filledFields = 0;
    const totalFields = 8;
    if (fullName) filledFields++;
    if (phoneNumber) filledFields++;
    if (country) filledFields++;
    if (address) filledFields++;
    if (gender && gender !== 'Not specified') filledFields++;
    if (dateOfBirth) filledFields++;
    if (cleanPan) filledFields++;
    if (aboutMe) filledFields++;

    const profileCompletion = Math.min(100, Math.round((filledFields / totalFields) * 100));

    const candidateUpdates = {
      ...(fullName && { fullName: fullName.trim() }),
      ...(phoneNumber && { phoneNumber: phoneNumber.trim() }),
      ...(country && { country: country.trim() }),
      ...(address && { address: address.trim() }),
      ...(gender && { gender: gender.trim() }),
      ...(dateOfBirth !== undefined && { dateOfBirth: String(dateOfBirth).trim() }),
      ...(cleanPan !== undefined && { panNumber: cleanPan }),
      ...(aboutMe && { aboutMe: aboutMe.trim() }),
      ...(organization !== undefined && { organization: organization.trim() }),
      ...(designation !== undefined && { designation: designation.trim() }),
      ...(preferences !== undefined && { preferences }),
      ...(cleanPhoto !== undefined && { profilePhoto: cleanPhoto, photoUrl: cleanPhoto }),
      profileCompletion,
      updatedAt: new Date().toISOString(),
    };

    const updatedCandidate = db.updateDoc('candidates', uid, candidateUpdates);

    logAudit(req, 'UPDATE_PROFILE', 'Candidate Management', `Profile updated by candidate: ${req.user.email}`);
    await db.assertFirestoreSynced();

    return res.json({
      success: true,
      message: 'Profile updated successfully',
      candidate: updatedCandidate,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update profile' });
  }
}

export async function verifyEmail(req, res) {
  try {
    await db.hydrateCollections(['users', 'candidates'], { force: true });
    const uid = req.user.uid;
    db.updateDoc('users', uid, { emailVerified: true });
    db.updateDoc('candidates', uid, { emailVerified: true });
    await db.assertFirestoreSynced();
    return res.json({ success: true, message: 'Email address successfully verified!' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to verify email' });
  }
}

export async function googleLogin(req, res) {
  try {
    const { email, fullName, photoUrl, firebaseUid, emailVerified, deviceId, deviceInfo, forceLogoutOtherDevice, sessionId: clientSessionId } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: 'Google account email is required.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    const incomingDeviceId = deviceId || req.headers['x-device-id'] || '';
    const incomingDeviceInfo = deviceInfo || 'Web Browser';
    await db.hydrateCollections(['users', 'candidates', 'deletedAccounts']);
    let user = db.findOne('users', u => (firebaseUid && (u.uid === firebaseUid || u.id === firebaseUid)) || u.email?.toLowerCase() === cleanEmail);
    if (isAccountDisabledOrDeleted(user) || await isAccountDeletedTombstone(firebaseUid || user?.uid, cleanEmail)) {
      if (user?.id || user?.uid) db.rollbackDoc('users', user.id || user.uid);
      return res.status(403).json({ success: false, code: 'ACCOUNT_DEACTIVATED', message: ACCOUNT_DEACTIVATED_MSG });
    }
    let candidate = null;

    const sessionId = clientSessionId || generateSessionId();
    const nowIso = new Date().toISOString();

    if (!user) {
      // Create new candidate user from Google profile (using canonical unique candidateId)
      const uid = firebaseUid || `usr_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      const candidateId = await resolveOrCreateCanonicalCandidateId({ uid, email: cleanEmail });
      user = {
        uid,
        id: uid,
        email: cleanEmail,
        fullName: fullName || cleanEmail.split('@')[0],
        photoUrl: photoUrl || '',
        role: 'Candidate', // Default Candidate role strictly enforced
        candidateId,
        status: 'Active',
        accountStatus: 'active',
        emailVerified: emailVerified ?? true,
        loginMethod: 'google',
        activeSessionId: sessionId,
        activeDeviceId: incomingDeviceId || sessionId,
        activeDeviceInfo: incomingDeviceInfo,
        activeSessionAt: nowIso,
        createdAt: nowIso,
        lastLoginAt: nowIso,
      };
      db.addDoc('users', user);

      candidate = {
        id: uid,
        uid,
        candidateId,
        fullName: user.fullName,
        email: cleanEmail,
        phoneNumber: '',
        country: '',
        status: 'Active',
        accountStatus: 'active',
        address: '',
        gender: 'Not specified',
        dateOfBirth: '',
        panNumber: '',
        aboutMe: '',
        photoUrl: photoUrl || '',
        profileCompletion: 0,
        emailVerified: emailVerified ?? true,
        rewardPoints: 0,
        activeCertificationsCount: 0,
        upcomingExamsCount: 0,
        certificatesEarnedCount: 0,
        coursesInProgressCount: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastLoginAt: nowIso,
      };
      db.addDoc('candidates', candidate);
      await Promise.allSettled([
        syncDocToFirestore('users', uid, user),
        syncDocToFirestore('candidates', uid, candidate),
        db.flushFirestoreWrites({ timeoutMs: 8000 }),
      ]);
      logAudit(req, 'REGISTER_GOOGLE', 'Authentication', `New candidate registered via Google: ${cleanEmail} (${candidateId})`);
    } else {
      const canonicalCandId = await resolveOrCreateCanonicalCandidateId({
        uid: user.uid || firebaseUid,
        email: cleanEmail,
        preferredCandidateId: user.candidateId,
      });
      // Existing user: update last login timestamp & active single-device session while keeping same candidateId
      const updateData = {
        ...(user.candidateId !== canonicalCandId ? { candidateId: canonicalCandId } : {}),
        status: 'Active',
        accountStatus: 'active',
        sessionRevokedAt: null,
        lastLoginAt: nowIso,
        loginMethod: 'google',
        photoUrl: photoUrl || user.photoUrl || '',
        activeSessionId: sessionId,
        activeDeviceId: incomingDeviceId || sessionId,
        activeDeviceInfo: incomingDeviceInfo,
        activeSessionAt: nowIso,
      };
      if (firebaseUid && !user.firebaseUid) {
        updateData.firebaseUid = firebaseUid;
      }
      user = db.updateDoc('users', user.id || user.uid, updateData) || { ...user, ...updateData };

      candidate = db.findOne('candidates', c => (firebaseUid && (c.uid === firebaseUid || c.id === firebaseUid)) || c.uid === user.uid || (user.email && c.email.toLowerCase() === user.email.toLowerCase()));
      if (candidate) {
        candidate = db.updateDoc('candidates', candidate.id || candidate.uid, {
          ...(candidate.candidateId !== canonicalCandId ? { candidateId: canonicalCandId } : {}),
          status: candidate.status || 'Active',
          accountStatus: candidate.accountStatus || 'active',
          lastLoginAt: nowIso,
          photoUrl: photoUrl || candidate.photoUrl || '',
        }) || { ...candidate, candidateId: canonicalCandId, lastLoginAt: nowIso };
      } else if (user.role === 'Candidate') {
        candidate = {
          id: user.uid || firebaseUid,
          uid: user.uid || firebaseUid,
          candidateId: canonicalCandId,
          fullName: user.fullName || cleanEmail.split('@')[0],
          email: cleanEmail,
          phoneNumber: user.phoneNumber || '',
          country: user.country || '',
          status: 'Active',
          accountStatus: 'active',
          address: '',
          gender: 'Not specified',
          dateOfBirth: '',
          panNumber: '',
          aboutMe: '',
          photoUrl: photoUrl || user.photoUrl || '',
          profileCompletion: 0,
          emailVerified: emailVerified ?? true,
          rewardPoints: 0,
          activeCertificationsCount: 0,
          upcomingExamsCount: 0,
          certificatesEarnedCount: 0,
          coursesInProgressCount: 0,
          createdAt: user.createdAt || nowIso,
          updatedAt: nowIso,
          lastLoginAt: nowIso,
        };
        db.setDoc('candidates', candidate.uid, candidate);
      }
      await Promise.allSettled([
        syncDocToFirestore('users', user.uid || user.id, user),
        ...(candidate ? [syncDocToFirestore('candidates', candidate.uid || candidate.id, candidate)] : []),
        db.flushFirestoreWrites({ timeoutMs: 8000 }),
      ]);
      logAudit(req, 'LOGIN_GOOGLE', 'Authentication', `User logged in via Google: ${cleanEmail} on ${incomingDeviceInfo}`);
    }

    const token = jwt.sign(
      { uid: user.uid, email: user.email, role: user.role, candidateId: user.candidateId, sessionId, deviceId: incomingDeviceId || sessionId },
      getJwtSecret(),
      { expiresIn: '30d' }
    );

    const examEnrollments = user.role === 'Candidate'
      ? await getCandidateExamEnrollments(user.uid, user.candidateId || candidate?.candidateId, user.email)
      : [];
    const firebaseCustomToken = await mintFirebaseCustomTokenSafe(user);

    return res.json({
      success: true,
      token,
      sessionId,
      ...(firebaseCustomToken ? { firebaseCustomToken } : {}),
      user: {
        uid: user.uid,
        id: user.uid,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        candidateId: user.candidateId,
        photoUrl: user.photoUrl,
        emailVerified: user.emailVerified,
        loginMethod: user.loginMethod || 'google',
      },
      candidate,
      examEnrollments,
    });
  } catch (err) {
    console.error('Google login error:', err);
    return res.status(500).json({ success: false, message: 'Google authentication failed.' });
  }
}

export async function logout(req, res) {
  try {
    const uid = req.user?.uid || req.user?.id;
    const reqEmail = (req.user?.email || '').toLowerCase().trim();
    const callerSessionId = req.sessionId || req.body?.sessionId || req.headers['x-session-id'] || null;
    const callerDeviceId = req.deviceId || req.body?.deviceId || req.headers['x-device-id'] || null;

    const user = db.findOne('users', u => (uid && (u.uid === uid || u.id === uid)) || (reqEmail && u.email?.toLowerCase() === reqEmail));
    if (user) {
      // Only clear the active session if this device owns it (prevents a kicked-out device from clearing a newer device's session)
      const ownsSession =
        !user.activeSessionId ||
        (callerSessionId && user.activeSessionId === callerSessionId) ||
        (callerDeviceId && user.activeDeviceId === callerDeviceId);

      if (ownsSession) {
        const cleared = {
          activeSessionId: null,
          activeDeviceId: null,
          activeDeviceInfo: null,
          activeSessionAt: null,
          lastLogoutAt: new Date().toISOString(),
        };
        db.updateDoc('users', user.id || user.uid, cleared);
        await syncDocToFirestore('users', user.uid || user.id, { ...user, ...cleared }).catch(() => {});
      }
      logAudit(req, 'LOGOUT', 'Authentication', `User logged out: ${user.email}`);
    }

    return res.json({ success: true, message: 'Logged out successfully.' });
  } catch (err) {
    console.error('Logout error:', err);
    return res.status(500).json({ success: false, message: 'Failed to log out.' });
  }
}

export async function sendOtp(req, res) {
  try {
    await db.hydrateCollections(['users', 'otpChallenges']);
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email address is required.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    const existingUser = db.findOne('users', u => u.email.toLowerCase() === cleanEmail);
    if (existingUser) {
      return res.status(400).json({ success: false, message: 'An account with this email already exists. Please log in.' });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = Date.now() + 10 * 60 * 1000;
    const challengeId = `otp_${cleanEmail.replace(/[^a-z0-9]/g, '_')}`;
    db.setDoc('otpChallenges', challengeId, { id: challengeId, email: cleanEmail, otp, expiresAt });

    console.log(`[AUTH] Registration OTP stored in Firestore for ${cleanEmail}`);

    return res.json({
      success: true,
      message: `A 6-digit verification code has been dispatched to ${cleanEmail}.`,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to send verification code. Please try again.' });
  }
}

export async function verifyOtp(req, res) {
  try {
    await db.hydrateCollection('otpChallenges', { force: true });
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ success: false, message: 'Email and verification code are required.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    const challengeId = `otp_${cleanEmail.replace(/[^a-z0-9]/g, '_')}`;
    const record = db.findOne('otpChallenges', r => r.id === challengeId || r.email === cleanEmail);

    if (!record) {
      return res.status(400).json({ success: false, message: 'Verification code not found or expired. Please request a new code.' });
    }

    if (Date.now() > Number(record.expiresAt || 0)) {
      db.deleteDoc('otpChallenges', record.id);
      return res.status(400).json({ success: false, message: 'Verification code has expired. Please request a new code.' });
    }

    if (String(record.otp) !== String(otp).trim()) {
      return res.status(400).json({ success: false, message: 'Invalid verification code. Please check and try again.' });
    }

    db.deleteDoc('otpChallenges', record.id);
    return res.json({ success: true, message: 'Email verified successfully!' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to verify OTP.' });
  }
}

export async function revokeOtherSessions(req, res) {
  try {
    await db.hydrateCollection('users', { force: true });
    const uid = req.user?.uid;
    if (!uid) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    const newSessionId = generateSessionId();
    const user = db.findOne('users', u => u.uid === uid || u.id === uid);
    if (user) {
      db.updateDoc('users', user.id, {
        activeSessionId: newSessionId,
        sessionsRevokedAt: new Date().toISOString(),
      });
    }
    await db.assertFirestoreSynced();
    return res.json({
      success: true,
      sessionId: newSessionId,
      message: 'All other active sessions have been revoked.',
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to revoke sessions.' });
  }
}

export async function forgotPassword(req, res) {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email address is required.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }

    const user = db.findOne('users', u => u.email.toLowerCase() === cleanEmail);
    if (!user) {
      return res.status(404).json({
        success: false,
        code: 'USER_NOT_FOUND',
        message: 'No registered account found with this email address.',
      });
    }

    // Try generating password reset link via Firebase Admin SDK if configured
    let resetLink = null;
    const adminAuth = getAuth();
    if (adminAuth) {
      try {
        const actionCodeSettings = {
          url: `${process.env.APP_URL || 'https://www.aiicqb.org'}/reset-password`,
          handleCodeInApp: true,
        };
        resetLink = await adminAuth.generatePasswordResetLink(cleanEmail, actionCodeSettings);
        console.log(`[Firebase Admin] Password reset link for ${cleanEmail}: ${resetLink}`);
      } catch (fbErr) {
        console.warn(`[Firebase Admin] generatePasswordResetLink note:`, fbErr.message);
      }
    }

    logAudit(req, 'FORGOT_PASSWORD', 'Authentication', `Password reset link requested for: ${cleanEmail}`);

    return res.json({
      success: true,
      message: `Password reset instructions have been dispatched to ${cleanEmail}. Please check your inbox.`,
      resetLink: resetLink || undefined,
    });
  } catch (err) {
    console.error('Forgot password error:', err);
    return res.status(500).json({ success: false, message: 'Failed to process password reset request. Please try again.' });
  }
}

export async function resetPassword(req, res) {
  try {
    const { email, newPassword, confirmPassword } = req.body;
    if (!email || !newPassword) {
      return res.status(400).json({ success: false, message: 'Email and new password are required.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters in length.' });
    }
    if (confirmPassword && newPassword !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'Passwords do not match.' });
    }

    const user = db.findOne('users', u => u.email.toLowerCase() === cleanEmail);
    if (!user) {
      return res.status(404).json({ success: false, message: 'No registered account found with this email address.' });
    }

    // Securely hash password with bcrypt
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    db.updateDoc('users', user.id || user.uid, {
      password: hashedPassword,
      updatedAt: new Date().toISOString(),
    });

    // Synchronize password update with Firebase Firestore
    syncDocToFirestore('users', user.id || user.uid, {
      password: hashedPassword,
      updatedAt: new Date().toISOString(),
    }).catch(() => {});

    logAudit(req, 'RESET_PASSWORD', 'Authentication', `Password reset completed for: ${cleanEmail}`);

    return res.json({
      success: true,
      message: 'Password reset successful! You can now log in with your new credentials.',
    });
  } catch (err) {
    console.error('Reset password error:', err);
    return res.status(500).json({ success: false, message: 'Failed to reset password. Please try again.' });
  }
}

export async function changePassword(req, res) {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body;
    const uid = req.user.uid;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ success: false, message: 'Please provide current and new password.' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'New password must be at least 6 characters long.' });
    }

    if (confirmPassword && newPassword !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'New passwords do not match.' });
    }

    const user = db.getDoc('users', uid);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    // Verify current password with bcrypt
    const isCurrentPasswordValid = await verifyPassword(currentPassword, user.password);
    if (!isCurrentPasswordValid) {
      return res.status(400).json({ success: false, message: 'Current password is incorrect. Please check and try again.' });
    }

    // Securely hash new password with bcrypt
    const hashedNewPassword = await bcrypt.hash(newPassword, 10);

    // Update password
    db.updateDoc('users', uid, {
      password: hashedNewPassword,
      updatedAt: new Date().toISOString(),
    });

    logAudit(req, 'CHANGE_PASSWORD', 'Authentication', `Password updated successfully for: ${user.email}`);

    return res.json({
      success: true,
      message: 'Password updated successfully! You can now log in with your new credentials.',
    });
  } catch (err) {
    console.error('Change password error:', err);
    return res.status(500).json({ success: false, message: 'Failed to update password.' });
  }
}

