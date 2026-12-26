/// <reference types="vite/client" />
import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { getAuth, Auth, setPersistence, browserLocalPersistence, browserSessionPersistence } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  Firestore,
} from 'firebase/firestore';
import { getStorage, FirebaseStorage } from 'firebase/storage';
import { getAnalytics, isSupported, Analytics } from 'firebase/analytics';

const metaEnv = (import.meta as any)?.env || {};

// Official Firebase Web Configuration for AIICQB Project
export const firebaseConfig = {
  apiKey: metaEnv.VITE_FIREBASE_API_KEY || "AIzaSyDNEP9BQ0WDwiVm7tgyZg5cGHwTz4zBFwg",
  authDomain: metaEnv.VITE_FIREBASE_AUTH_DOMAIN || "aiicqb.firebaseapp.com",
  databaseURL: metaEnv.VITE_FIREBASE_DATABASE_URL || "https://aiicqb-default-rtdb.firebaseio.com",
  projectId: metaEnv.VITE_FIREBASE_PROJECT_ID || "aiicqb",
  storageBucket: metaEnv.VITE_FIREBASE_STORAGE_BUCKET || "aiicqb.firebasestorage.app",
  messagingSenderId: metaEnv.VITE_FIREBASE_MESSAGING_SENDER_ID || "264513188105",
  appId: metaEnv.VITE_FIREBASE_APP_ID || "1:264513188105:web:898df76665fde15ee7a3d8",
  measurementId: metaEnv.VITE_FIREBASE_MEASUREMENT_ID || "G-TJLMTN5XT5"
};

// Initialize Firebase App instance singleton
export const app: FirebaseApp = !getApps().length ? initializeApp(firebaseConfig) : getApp();

// Firebase Core Services
export const auth: Auth = getAuth(app);
if (typeof window !== 'undefined') {
  const remember = (() => {
    try {
      return localStorage.getItem('aicqb_remember_me') !== 'false';
    } catch (_) {
      return true;
    }
  })();
  setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence).catch(() => {});
}

const databaseId = ((import.meta as any)?.env?.VITE_FIRESTORE_DATABASE_ID) || 'defalut';
export const db: Firestore = (() => {
  if (typeof window !== 'undefined') {
    try {
      return initializeFirestore(
        app,
        {
          localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
        },
        databaseId
      );
    } catch (_) {
      // Fallback if Firestore was already initialized in this window (e.g. Vite HMR)
    }
  }
  return getFirestore(app, databaseId);
})();
export const storage: FirebaseStorage = getStorage(app);

// Safe Analytics initialization
let analyticsInstance: Analytics | null = null;
if (typeof window !== 'undefined') {
  isSupported().then((supported) => {
    if (supported) {
      analyticsInstance = getAnalytics(app);
    }
  }).catch(() => { });
}
export const analytics = analyticsInstance;

export default app;
