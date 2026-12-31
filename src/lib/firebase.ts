import { initializeApp, getApps, deleteApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  deleteUser,
  signOut,
} from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const envProjectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim();
const envApiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim();
const envAuthDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim();
const envStorageBucket = import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim();
const envMessagingSenderId = import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim();
const envAppId = import.meta.env.VITE_FIREBASE_APP_ID?.trim();
const envDatabaseId = import.meta.env.VITE_FIREBASE_DATABASE_ID?.trim();
const envOAuthClientId = import.meta.env.VITE_FIREBASE_OAUTH_CLIENT_ID?.trim();

import { APP_CHANNEL, IS_BETA } from './channel';

const hasCustomProject = Boolean(envProjectId && envApiKey && envAuthDomain && envAppId);

export { APP_CHANNEL, IS_BETA };
export const isStagingEnv = IS_BETA;

export const activeFirebaseConfig = {
  projectId: hasCustomProject ? envProjectId! : firebaseConfig.projectId,
  apiKey: hasCustomProject ? envApiKey! : firebaseConfig.apiKey,
  authDomain: hasCustomProject ? envAuthDomain! : firebaseConfig.authDomain,
  storageBucket: hasCustomProject ? (envStorageBucket || '') : firebaseConfig.storageBucket,
  messagingSenderId: hasCustomProject ? (envMessagingSenderId || '') : firebaseConfig.messagingSenderId,
  appId: hasCustomProject ? envAppId! : firebaseConfig.appId,
  firestoreDatabaseId: envDatabaseId || firebaseConfig.firestoreDatabaseId,
  oAuthClientId: envOAuthClientId || firebaseConfig.oAuthClientId || '',
};

// Channel isolation is guaranteed either by a separate Firebase project/database
// OR automatically by the beta_ Firestore collection prefix when VITE_APP_CHANNEL=beta.
export const isStagingDatabaseIsolated = true;

const app = getApps().find((a) => a.name === '[DEFAULT]') || initializeApp(activeFirebaseConfig);

export const db = getFirestore(app, activeFirebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  const rawMessage = errInfo.error || '';
  if (rawMessage.includes('Missing or insufficient permissions') || rawMessage.includes('PERMISSION_DENIED')) {
    throw new Error('عذراً، ليس لديك صلاحية كافية لتنفيذ هذه العملية.');
  }
  if (rawMessage.includes('offline') || rawMessage.includes('unavailable')) {
    throw new Error('تعذر الاتصال بالخادم. يرجى التحقق من الإنترنت والمحاولة مجدداً.');
  }
  if (rawMessage.includes('not-found') || rawMessage.includes('No document')) {
    throw new Error('البيانات المطلوبة غير موجودة أو تم حذفها.');
  }
  throw new Error('حدث خطأ أثناء معالجة البيانات. يرجى المحاولة مجدداً.');
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

/**
 * Creates a temporary secondary Firebase app instance so a logged-in teacher
 * can provision a student's Email/Password Auth account without displacing
 * the teacher's active Google Auth session.
 */
export async function createSecondaryAuthAccount(email: string, password: string): Promise<string> {
  const appName = `student-provision-${Date.now()}`;
  const secondaryApp = initializeApp(activeFirebaseConfig, appName);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    const uid = cred.user.uid;
    await signOut(secondaryAuth);
    return uid;
  } finally {
    await deleteApp(secondaryApp).catch(() => {});
  }
}

export async function createSecondaryAuthAccountWithRollback<T>(
  email: string,
  password: string,
  onCreated: (uid: string) => Promise<T>
): Promise<T> {
  const appName = `student-provision-${Date.now()}`;
  const secondaryApp = initializeApp(activeFirebaseConfig, appName);
  const secondaryAuth = getAuth(secondaryApp);
  let createdUser: Awaited<ReturnType<typeof createUserWithEmailAndPassword>>['user'] | null = null;
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    createdUser = cred.user;
    return await onCreated(cred.user.uid);
  } catch (err) {
    if (createdUser) {
      await deleteUser(createdUser).catch(() => {});
    }
    throw err;
  } finally {
    await signOut(secondaryAuth).catch(() => {});
    await deleteApp(secondaryApp).catch(() => {});
  }
}

export { buildStudentLoginEmail } from './firebase-email';
