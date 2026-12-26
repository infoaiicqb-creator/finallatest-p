import admin from 'firebase-admin';
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let firebaseApp = null;
let firestoreDb = null;
let firebaseAuth = null;
let connectionStatus = {
  isConfigured: false,
  isConnected: false,
  mode: 'Local Persistent Hybrid Storage',
  projectId: process.env.FIREBASE_PROJECT_ID || 'aiicqb',
  clientEmail: process.env.FIREBASE_CLIENT_EMAIL || '',
  lastSyncAt: null,
  syncedCollectionsCount: 0,
  error: null,
};

export function initFirebase(customConfig = null) {
  try {
    const serviceAccountPath = [
      path.resolve(__dirname, 'serviceAccountKey.json'),
      path.resolve(process.cwd(), 'serviceAccountKey.json'),
    ].find(p => fs.existsSync(p)) || path.resolve(__dirname, 'serviceAccountKey.json');
    let credential = null;
    let projectId = customConfig?.projectId || process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'aiicqb';
    let clientEmail = customConfig?.clientEmail || process.env.FIREBASE_CLIENT_EMAIL || '';
    let privateKey = customConfig?.privateKey || process.env.FIREBASE_PRIVATE_KEY || '';

    // Check for raw, escaped-quote, or base64 service account JSON in environment variables (Vercel-friendly)
    let envServiceAccountJson = customConfig?.serviceAccountJson ||
      process.env.FIREBASE_SERVICE_ACCOUNT ||
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
      process.env.FIREBASE_SERVICE_ACCOUNT_KEY ||
      process.env.FIREBASE_ADMIN_CREDENTIALS ||
      process.env.FIREBASE_CONFIG;

    if (envServiceAccountJson) {
      try {
        let rawSa = typeof envServiceAccountJson === 'string' ? envServiceAccountJson.trim() : envServiceAccountJson;
        if (typeof rawSa === 'string' && ((rawSa.startsWith('"') && rawSa.endsWith('"')) || (rawSa.startsWith("'") && rawSa.endsWith("'")))) {
          try {
            const unwrapped = JSON.parse(rawSa);
            rawSa = unwrapped;
          } catch (_) {
            rawSa = rawSa.slice(1, -1);
          }
        }
        let saObj = typeof rawSa === 'string'
          ? (rawSa.trim().startsWith('{') ? JSON.parse(rawSa) : null)
          : rawSa;

        // Try base64 decoding if not direct JSON
        if (!saObj && typeof rawSa === 'string') {
          try {
            const decoded = Buffer.from(rawSa, 'base64').toString('utf8');
            if (decoded.trim().startsWith('{')) {
              saObj = JSON.parse(decoded);
            }
          } catch (_) {}
        }

        if (saObj && (saObj.private_key || saObj.privateKey) && (saObj.client_email || saObj.clientEmail)) {
          credential = admin.credential.cert({
            projectId: saObj.project_id || saObj.projectId || projectId,
            clientEmail: saObj.client_email || saObj.clientEmail,
            privateKey: String(saObj.private_key || saObj.privateKey || '').replace(/\\n/g, '\n'),
          });
          projectId = saObj.project_id || saObj.projectId || projectId;
          clientEmail = saObj.client_email || saObj.clientEmail || clientEmail;
        }
      } catch (saErr) {
        connectionStatus.error = `Service Account JSON parse failed: ${saErr.message}`;
        console.warn('[Firebase] Failed to parse provided service account JSON:', saErr.message);
      }
    }

    // Check dedicated base64 environment variable
    if (!credential && process.env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
      try {
        const decoded = Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf8');
        const saObj = JSON.parse(decoded);
        if (saObj && saObj.private_key && saObj.client_email) {
          credential = admin.credential.cert({
            projectId: saObj.project_id || projectId,
            clientEmail: saObj.client_email,
            privateKey: saObj.private_key.replace(/\\n/g, '\n'),
          });
          projectId = saObj.project_id || projectId;
          clientEmail = saObj.client_email;
        }
      } catch (b64Err) {
        console.warn('[Firebase] Failed to parse FIREBASE_SERVICE_ACCOUNT_BASE64:', b64Err.message);
      }
    }

    // Handle escaped newlines and wrapping quotes in private key
    if (privateKey) {
      privateKey = privateKey.trim();
      if ((privateKey.startsWith('"') && privateKey.endsWith('"')) || (privateKey.startsWith("'") && privateKey.endsWith("'"))) {
        privateKey = privateKey.slice(1, -1);
      }
      privateKey = privateKey.replace(/\\n/g, '\n');
    }

    // Check if serviceAccountKey.json exists on disk
    if (!credential && fs.existsSync(serviceAccountPath)) {
      try {
        const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf-8'));
        if (serviceAccount.private_key && serviceAccount.client_email) {
          credential = admin.credential.cert(serviceAccount);
          projectId = serviceAccount.project_id || projectId;
          clientEmail = serviceAccount.client_email || clientEmail;
        }
      } catch (e) {
        console.warn('Failed to parse serviceAccountKey.json:', e.message);
      }
    }

    // Check manual private key & client email
    if (!credential && privateKey && privateKey.length > 30 && clientEmail) {
      credential = admin.credential.cert({
        projectId,
        clientEmail,
        privateKey,
      });
    }

    // Check if Google Application Credentials file explicitly set in env
    if (!credential && process.env.GOOGLE_APPLICATION_CREDENTIALS && fs.existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS)) {
      credential = admin.credential.applicationDefault();
    }

    connectionStatus.projectId = projectId;
    connectionStatus.clientEmail = clientEmail;

    if (credential) {
      // Reuse existing default app or create uniquely named app if customConfig re-initializes (avoids async delete race)
      if (admin.apps.length > 0 && !customConfig) {
        firebaseApp = admin.app();
      } else {
        const appName = admin.apps.length > 0 ? `aiicqb_${Date.now()}` : '[DEFAULT]';
        firebaseApp = appName === '[DEFAULT]'
          ? admin.initializeApp({
              credential,
              projectId,
              databaseURL: process.env.FIREBASE_DATABASE_URL || "https://aiicqb-default-rtdb.firebaseio.com",
            })
          : admin.initializeApp(
              {
                credential,
                projectId,
                databaseURL: process.env.FIREBASE_DATABASE_URL || "https://aiicqb-default-rtdb.firebaseio.com",
              },
              appName
            );
      }

      const firestoreDbId = process.env.FIRESTORE_DATABASE_ID || 'defalut';
      firestoreDb = getAdminFirestore(firebaseApp, firestoreDbId);
      firebaseAuth = admin.auth(firebaseApp);

      connectionStatus.isConfigured = true;
      connectionStatus.isConnected = true;
      connectionStatus.mode = 'Live Google Cloud Firestore';
      connectionStatus.error = null;
      console.log(`[Firebase] Initialized dynamic Firebase Admin SDK for project: ${connectionStatus.projectId}`);
    } else {
      connectionStatus.isConfigured = !!projectId;
      connectionStatus.isConnected = false;
      connectionStatus.mode = 'Local Persistent Hybrid Storage';
      connectionStatus.error = 'Awaiting Service Account private key or serviceAccountKey.json configuration.';
      firestoreDb = null;
      firebaseAuth = null;
      console.log(`[Firebase] Running in Local Persistent Hybrid Storage (Awaiting Cloud Credentials for ${projectId})`);
    }
  } catch (err) {
    connectionStatus.isConfigured = !!(process.env.FIREBASE_PROJECT_ID || customConfig?.projectId);
    connectionStatus.isConnected = false;
    connectionStatus.mode = 'Local Persistent Hybrid Storage';
    connectionStatus.error = err.message;
    firestoreDb = null;
    firebaseAuth = null;
    console.warn(`[Firebase] Running in local hybrid mode: ${err.message}`);
  }

  return { firebaseApp, firestoreDb, firebaseAuth, status: connectionStatus };
}

// Initial bootstrap
initFirebase();

export function getFirestore() {
  if (!firestoreDb && connectionStatus.isConfigured) {
    initFirebase();
  }
  return firestoreDb;
}

export function getAuth() {
  if (!firebaseAuth && connectionStatus.isConfigured) {
    initFirebase();
  }
  return firebaseAuth;
}

export function getFirestoreDatabaseId() {
  return process.env.FIRESTORE_DATABASE_ID || 'defalut';
}

export function getFirebaseStatus() {
  return {
    ...connectionStatus,
    databaseId: getFirestoreDatabaseId(),
    envReady: {
      hasServiceAccountEnv: Boolean(
        process.env.FIREBASE_SERVICE_ACCOUNT ||
        process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
        process.env.FIREBASE_SERVICE_ACCOUNT_KEY ||
        process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 ||
        process.env.FIREBASE_ADMIN_CREDENTIALS
      ),
      hasClientEmailEnv: Boolean(process.env.FIREBASE_CLIENT_EMAIL),
      hasPrivateKeyEnv: Boolean(process.env.FIREBASE_PRIVATE_KEY),
    },
    timestamp: new Date().toISOString(),
  };
}

/**
 * Sync a single document to Firebase Firestore in real-time
/**
 * Sync (create/upsert) a single document to Firebase Firestore in real-time.
 * Set `onlyIfExists: true` for update-only mutations so a deleted document is never recreated.
 */
export async function syncDocToFirestore(collectionName, docId, data, { onlyIfExists = false } = {}) {
  const dbInstance = getFirestore();
  if (!dbInstance || !connectionStatus.isConnected) return false;
  try {
    const { _firestoreDocId, ...cleanData } = data || {};
    const docRef = dbInstance.collection(collectionName).doc(String(docId));
    if (onlyIfExists) {
      const snap = await docRef.get();
      if (!snap.exists) {
        console.warn(`[Firebase] Skipped update on non-existent/deleted doc ${collectionName}/${docId}`);
        return { ok: false, notFound: true };
      }
    }
    await docRef.set(
      {
        ...cleanData,
        syncedToFirestoreAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    connectionStatus.lastSyncAt = new Date().toISOString();
    return true;
  } catch (err) {
    console.error(`[Firebase] Error syncing ${collectionName}/${docId} to Firestore:`, err.message);
    return false;
  }
}

/**
 * Update an existing document in Firebase Firestore WITHOUT recreating it if it was deleted.
 * Returns { ok: true } on success, { ok: false, notFound: true } if missing in Firestore, or { ok: false, error }.
 */
export async function updateDocInFirestore(collectionName, docId, updates) {
  const dbInstance = getFirestore();
  if (!dbInstance || !connectionStatus.isConnected) return { ok: false, offline: true };
  try {
    const { _firestoreDocId, id, _id, ...cleanUpdates } = updates || {};
    const docRef = dbInstance.collection(collectionName).doc(String(docId));
    const res = await dbInstance.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        return { ok: false, notFound: true };
      }
      tx.set(
        docRef,
        {
          ...cleanUpdates,
          syncedToFirestoreAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      return { ok: true };
    });
    if (res.notFound) {
      console.warn(`[Firebase] Refused to recreate deleted document ${collectionName}/${docId} during update`);
      return res;
    }
    connectionStatus.lastSyncAt = new Date().toISOString();
    return res;
  } catch (err) {
    console.error(`[Firebase] Error updating ${collectionName}/${docId} in Firestore:`, err.message);
    return { ok: false, error: err.message };
  }
}

/**
 * Delete a document from Firebase Firestore in real-time
 */
export async function deleteDocFromFirestore(collectionName, docId) {
  const dbInstance = getFirestore();
  if (!dbInstance || !connectionStatus.isConnected) return false;
  try {
    const docRef = dbInstance.collection(collectionName).doc(String(docId));
    await docRef.delete();
    const verifySnap = await docRef.get();
    if (verifySnap.exists) {
      console.error(`[Firebase] Verification failed: ${collectionName}/${docId} still exists after delete.`);
      return false;
    }
    connectionStatus.lastSyncAt = new Date().toISOString();
    return true;
  } catch (err) {
    console.error(`[Firebase] Error deleting ${collectionName}/${docId} from Firestore:`, err.message);
    return false;
  }
}

/**
 * Fully sync an entire collection to Firebase Firestore (chunked in batches of 400)
 */
export async function syncCollectionToFirestore(collectionName, items) {
  const dbInstance = getFirestore();
  if (!dbInstance || !connectionStatus.isConnected) {
    return { success: false, message: 'Firebase Firestore is not connected', count: 0 };
  }
  try {
    const colRef = dbInstance.collection(collectionName);
    const list = Array.isArray(items) ? items : [];
    let count = 0;

    for (let i = 0; i < list.length; i += 400) {
      const chunk = list.slice(i, i + 400);
      const batch = dbInstance.batch();
      for (const item of chunk) {
        const { _firestoreDocId, ...cleanItem } = item || {};
        const docId = String(_firestoreDocId || item.id || item.uid || item.candidateId || item.certificateNo || `item_${count}`);
        const docRef = colRef.doc(docId);
        batch.set(
          docRef,
          {
            ...cleanItem,
            syncedToFirestoreAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        count++;
      }
      await batch.commit();
    }

    connectionStatus.lastSyncAt = new Date().toISOString();
    connectionStatus.syncedCollectionsCount = (connectionStatus.syncedCollectionsCount || 0) + 1;
    return { success: true, count, collection: collectionName };
  } catch (err) {
    console.error(`[Firebase] Bulk sync failed for ${collectionName}:`, err.message);
    return { success: false, error: err.message, count: 0 };
  }
}

/**
 * Atomically increment and persist a sequence counter in Firestore
 */
export async function incrementCounterInFirestore(sequenceName, initialVal = 1) {
  const dbInstance = getFirestore();
  if (!dbInstance || !connectionStatus.isConnected) return null;
  try {
    const docRef = dbInstance.collection('counters').doc(String(sequenceName));
    const nextVal = await dbInstance.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      const existing = snap.exists ? Number(snap.data()?.currentVal || 0) : 0;
      const resolved = snap.exists ? Math.max(existing + 1, Number(initialVal || 1)) : Number(initialVal || 1);
      tx.set(
        docRef,
        {
          id: sequenceName,
          name: sequenceName,
          currentVal: resolved,
          updatedAt: new Date().toISOString(),
          syncedToFirestoreAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      return resolved;
    });
    return nextVal;
  } catch (err) {
    console.warn(`[Firebase] Counter transaction note (${sequenceName}):`, err.message);
    return null;
  }
}

/**
 * Query documents from Firebase Firestore safely (with option to propagate errors when strict read is required)
 */
export async function fetchCollectionFromFirestore(
  collectionName,
  queryBuilder = null,
  { strict = false, timeoutMs = 8000, selectFields = null, limitCount = null } = {}
) {
  const dbInstance = getFirestore();
  if (!dbInstance || !connectionStatus.isConnected) return [];
  try {
    let ref = dbInstance.collection(collectionName);
    if (typeof queryBuilder === 'function') {
      ref = queryBuilder(ref);
    }
    if (Array.isArray(selectFields) && selectFields.length > 0 && typeof ref.select === 'function') {
      ref = ref.select(...selectFields);
    }
    if (typeof limitCount === 'number' && limitCount > 0 && typeof ref.limit === 'function') {
      ref = ref.limit(limitCount);
    }
    const snap = await Promise.race([
      ref.get(),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`Firestore read timeout (${collectionName})`)), timeoutMs)),
    ]);
    if (!snap || snap.empty) return [];
    return snap.docs.map(doc => {
      const data = doc.data() || {};
      return { ...data, id: data.id || doc.id, _firestoreDocId: doc.id };
    });
  } catch (err) {
    console.warn(`[Firebase] Read ${collectionName} fallback:`, err.message);
    if (strict) throw err;
    return [];
  }
}

/**
 * Test Firebase Connection and Firestore responsiveness
 */
export async function testFirebaseConnection() {
  const status = getFirebaseStatus();
  if (!firestoreDb) {
    return {
      connected: false,
      status: 'Standby / Local Fallback Mode',
      projectId: status.projectId,
      message: 'Firebase is running in local persistent JSON mode. To connect to live cloud Firestore, enter valid Service Account credentials in System Settings.',
    };
  }

  try {
    const start = Date.now();
    const pingRef = firestoreDb.collection('_system_health').doc('ping');
    await pingRef.set({
      pingAt: admin.firestore.FieldValue.serverTimestamp(),
      platform: 'AIICQB Executive System',
      version: '2026.1.0-PROD',
    });
    const latencyMs = Date.now() - start;

    return {
      connected: true,
      status: 'Live & Synchronized',
      projectId: status.projectId,
      latencyMs,
      message: `Successfully connected to Firebase Firestore (${status.projectId}) in ${latencyMs}ms.`,
    };
  } catch (err) {
    return {
      connected: false,
      status: 'Configuration Error',
      projectId: status.projectId,
      error: err.message,
      message: `Firebase connection test failed: ${err.message}`,
    };
  }
}

export default {
  initFirebase,
  getFirestore,
  getAuth,
  getFirebaseStatus,
  getFirestoreDatabaseId,
  syncDocToFirestore,
  updateDocInFirestore,
  deleteDocFromFirestore,
  syncCollectionToFirestore,
  incrementCounterInFirestore,
  fetchCollectionFromFirestore,
  testFirebaseConnection,
};
