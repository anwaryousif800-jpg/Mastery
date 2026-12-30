import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  onIdTokenChanged,
  signInWithPopup,
  signInWithCredential,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp,
} from 'firebase/firestore';
import {
  activeFirebaseConfig,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  buildStudentLoginEmail,
} from '../lib/firebase';
import { colName } from '../lib/channel';
import { getApiBaseUrl } from '../lib/api';
import { StudentAccount, TeacherInvite, TeacherProfile } from '../types';
import {
  clearBackgroundNotificationSession,
  isNativeMobileApp,
  nativeGoogleSignIn,
  nativeGoogleSignOut,
  syncBackgroundNotificationConfig,
} from '../lib/capacitorBridge';

export type AuthRole = 'teacher' | 'student' | null;

export const ROOT_ADMIN_EMAIL = 'anwaryousif800@gmail.com';

interface AuthContextValue {
  authReady: boolean;
  user: User | null;
  role: AuthRole;
  teacherProfile: TeacherProfile | null;
  studentProfile: StudentAccount | null;
  isAdmin: boolean;
  isRootAdmin: boolean;
  canEditQuizzes: boolean;
  signInTeacherWithGoogle: () => Promise<TeacherProfile>;
  signInStudentWithCredentials: (identifier: string, password: string) => Promise<StudentAccount>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<AuthRole>(null);
  const [teacherProfile, setTeacherProfile] = useState<TeacherProfile | null>(null);
  const [studentProfile, setStudentProfile] = useState<StudentAccount | null>(null);

  async function resolveGoogleTeacher(
    firebaseUser: User,
    throwOnUnauthorized: boolean
  ): Promise<TeacherProfile | null> {
    const emailLower = (firebaseUser.email || '').trim().toLowerCase();
    const isRoot = emailLower === ROOT_ADMIN_EMAIL;
    const teacherRef = doc(db, colName('teachers'), firebaseUser.uid);

    let snap;
    try {
      snap = await getDoc(teacherRef);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `${colName('teachers')}/${firebaseUser.uid}`);
    }

    if (snap.exists()) {
      const data = snap.data() as Partial<TeacherProfile>;
      const active = isRoot ? true : data.active !== false;
      if (!active) {
        await firebaseSignOut(auth);
        setRole(null);
        setTeacherProfile(null);
        setStudentProfile(null);
        if (throwOnUnauthorized) {
          throw new Error('تم إيقاف هذا الحساب مؤقتاً من قِبل الإدارة.');
        }
        return null;
      }

      // Ensure legacy root admin/admin documents have active, role & canEditQuizzes synced
      const resolvedRole: 'admin' | 'teacher' = isRoot ? 'admin' : data.role === 'admin' ? 'admin' : 'teacher';
      const needsAdminSync =
        (isRoot && (data.active !== true || data.role !== 'admin' || data.canEditQuizzes !== true)) ||
        (!isRoot && resolvedRole === 'admin' && data.canEditQuizzes !== true);
      if (needsAdminSync) {
        try {
          await updateDoc(teacherRef, {
            role: resolvedRole,
            active: true,
            canEditQuizzes: true,
          });
        } catch {
          // Non-fatal if rules deny on transient state
        }
      }

      const resolved: TeacherProfile = {
        uid: data.uid || firebaseUser.uid,
        email: (data.email || emailLower).toLowerCase(),
        name: data.name || firebaseUser.displayName || 'معلم',
        photoUrl: data.photoUrl || firebaseUser.photoURL || undefined,
        role: resolvedRole,
        active: true,
        canEditQuizzes: isRoot || resolvedRole === 'admin' ? true : data.canEditQuizzes === true,
        createdAt: data.createdAt,
      };
      setTeacherProfile(resolved);
      setStudentProfile(null);
      setRole('teacher');
      return resolved;
    }

    // First-time sign-in: root admin bootstraps directly, everyone else must be on approved_teachers
    let assignedRole: 'admin' | 'teacher' = 'teacher';
    let inviteName = '';
    let inviteCanEdit = false;

    if (isRoot) {
      assignedRole = 'admin';
      inviteCanEdit = true;
    } else {
      const inviteRef = doc(db, colName('approved_teachers'), emailLower);
      let inviteSnap;
      try {
        inviteSnap = await getDoc(inviteRef);
      } catch {
        inviteSnap = null;
      }

      if (!inviteSnap || !inviteSnap.exists()) {
        await firebaseSignOut(auth);
        setRole(null);
        setTeacherProfile(null);
        setStudentProfile(null);
        if (throwOnUnauthorized) {
          throw new Error(
            'عذراً، هذا الحساب غير مصرح له بالدخول إلى لوحة المعلمين. يرجى التواصل مع مسؤول المنصة لإضافة بريدك الإلكتروني.'
          );
        }
        return null;
      }

      const invite = inviteSnap.data() as Partial<TeacherInvite>;
      if (invite.active !== true) {
        await firebaseSignOut(auth);
        setRole(null);
        setTeacherProfile(null);
        setStudentProfile(null);
        if (throwOnUnauthorized) {
          throw new Error('تم تعطيل صلاحية هذا البريد الإلكتروني من قِبل الإدارة.');
        }
        return null;
      }

      assignedRole = invite.role === 'admin' ? 'admin' : 'teacher';
      inviteName = invite.name || '';
      inviteCanEdit = assignedRole === 'admin' ? true : invite.canEditQuizzes === true;
    }

    const displayName = firebaseUser.displayName || inviteName || 'معلم';
    const profilePayload: Record<string, unknown> = {
      uid: firebaseUser.uid,
      email: emailLower,
      name: displayName,
      role: assignedRole,
      active: true,
      canEditQuizzes: inviteCanEdit,
      createdAt: serverTimestamp(),
    };
    if (firebaseUser.photoURL) {
      profilePayload.photoUrl = firebaseUser.photoURL;
    }

    try {
      await setDoc(teacherRef, profilePayload);
    } catch (err) {
      await firebaseSignOut(auth);
      handleFirestoreError(err, OperationType.CREATE, `${colName('teachers')}/${firebaseUser.uid}`);
    }

    const resolved: TeacherProfile = {
      uid: firebaseUser.uid,
      email: emailLower,
      name: displayName,
      photoUrl: firebaseUser.photoURL || undefined,
      role: assignedRole,
      active: true,
      canEditQuizzes: inviteCanEdit,
    };
    setTeacherProfile(resolved);
    setStudentProfile(null);
    setRole('teacher');
    return resolved;
  }

  async function resolveUserProfile(firebaseUser: User | null) {
    if (!firebaseUser) {
      setRole(null);
      setTeacherProfile(null);
      setStudentProfile(null);
      return;
    }

    const isGoogle = firebaseUser.providerData.some((p) => p.providerId === 'google.com');

    if (isGoogle) {
      await resolveGoogleTeacher(firebaseUser, false);
    } else {
      const studentRef = doc(db, colName('students'), firebaseUser.uid);
      let snap;
      try {
        snap = await getDoc(studentRef);
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `${colName('students')}/${firebaseUser.uid}`);
      }
      if (snap.exists()) {
        const data = snap.data();
        const student: StudentAccount = {
          id: snap.id,
          uid: data.uid,
          name: data.name,
          code: data.code,
          username: data.username,
          email: data.email,
          contactEmail: data.contactEmail,
          phone: data.phone || undefined,
          teacherId: data.teacherId,
          createdAt: data.createdAt?.toDate?.()?.toISOString?.() || '',
        };
        setStudentProfile(student);
        setTeacherProfile(null);
        setRole('student');
      } else {
        setRole(null);
        setStudentProfile(null);
        setTeacherProfile(null);
      }
    }
  }

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      try {
        await resolveUserProfile(firebaseUser);
      } catch (err) {
        console.error('Auth resolution error:', err);
      } finally {
        setAuthReady(true);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!isNativeMobileApp()) return;
    if (role === 'student' && studentProfile) {
      const syncStudentToken = (firebaseUser: User | null) => {
        if (!firebaseUser || firebaseUser.uid !== studentProfile.uid) return;
        firebaseUser
          .getIdToken()
          .then((idToken) => {
            const refreshToken =
              (firebaseUser as unknown as { refreshToken?: string }).refreshToken || '';
            return syncBackgroundNotificationConfig({
              apiBaseUrl: getApiBaseUrl() || undefined,
              userRole: 'student',
              userUid: studentProfile.uid,
              teacherId: studentProfile.teacherId,
              studentUid: studentProfile.uid,
              firebaseProjectId: activeFirebaseConfig.projectId,
              firebaseDatabaseId: activeFirebaseConfig.firestoreDatabaseId,
              firebaseApiKey: activeFirebaseConfig.apiKey,
              idToken,
              refreshToken,
            });
          })
          .catch(() => {});
      };
      syncStudentToken(auth.currentUser);
      return onIdTokenChanged(auth, syncStudentToken);
    }
    if (role === 'teacher' && teacherProfile) {
      const syncTeacherToken = (firebaseUser: User | null) => {
        if (!firebaseUser || firebaseUser.uid !== teacherProfile.uid) return;
        firebaseUser
          .getIdToken()
          .then((idToken) => {
            const refreshToken =
              (firebaseUser as unknown as { refreshToken?: string }).refreshToken || '';
            return syncBackgroundNotificationConfig({
              apiBaseUrl: getApiBaseUrl() || undefined,
              userRole: 'teacher',
              userUid: teacherProfile.uid,
              teacherId: teacherProfile.uid,
              firebaseProjectId: activeFirebaseConfig.projectId,
              firebaseDatabaseId: activeFirebaseConfig.firestoreDatabaseId,
              firebaseApiKey: activeFirebaseConfig.apiKey,
              idToken,
              refreshToken,
            });
          })
          .catch(() => {});
      };
      syncTeacherToken(auth.currentUser);
      return onIdTokenChanged(auth, syncTeacherToken);
    }
  }, [role, studentProfile, teacherProfile]);

  async function signInTeacherWithGoogle(): Promise<TeacherProfile> {
    let firebaseUser: User;
    if (isNativeMobileApp()) {
      try {
        const tokens = await nativeGoogleSignIn(activeFirebaseConfig.oAuthClientId || '');
        const credential = GoogleAuthProvider.credential(tokens.idToken, tokens.accessToken);
        const cred = await signInWithCredential(auth, credential);
        firebaseUser = cred.user;
      } catch (err: unknown) {
        const raw = err instanceof Error ? err.message : String(err || '');
        console.error('[NativeGoogleSignIn]', raw);
        if (
          raw.includes('[16]') ||
          raw.includes('reauth failed') ||
          raw.includes('DEVELOPER_ERROR') ||
          raw.includes('10:') ||
          raw.includes('code 10')
        ) {
          throw new Error(
            `فشل التحقق من حساب Google على الهاتف. تأكد من مطابقة بصمة SHA-1 للملف المثبت فعلياً مع بصمة Firebase Console، وأن ملف توقيع GitHub ثابت (وليس debug عشوائي). [${raw}]`
          );
        }
        throw err instanceof Error
          ? err
          : new Error('تعذر إتمام تسجيل الدخول عبر Google على الهاتف.');
      }
    } else {
      const cred = await signInWithPopup(auth, googleProvider);
      firebaseUser = cred.user;
    }

    const profile = await resolveGoogleTeacher(firebaseUser, true);
    if (!profile) {
      throw new Error('غير مصرح لهذا الحساب بالدخول إلى لوحة المعلمين.');
    }
    return profile;
  }

  async function signInStudentWithCredentials(
    identifier: string,
    password: string
  ): Promise<StudentAccount> {
    const email = buildStudentLoginEmail(identifier);
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const studentRef = doc(db, colName('students'), cred.user.uid);
    const snap = await getDoc(studentRef);
    if (!snap.exists()) {
      await firebaseSignOut(auth);
      throw new Error('لم يتم العثور على ملف الطالب. يرجى مراجعة المعلم.');
    }
    const data = snap.data();
    const student: StudentAccount = {
      id: snap.id,
      uid: data.uid,
      name: data.name,
      code: data.code,
      username: data.username,
      email: data.email,
      contactEmail: data.contactEmail,
      phone: data.phone || undefined,
      teacherId: data.teacherId,
      createdAt: data.createdAt?.toDate?.()?.toISOString?.() || '',
    };
    setStudentProfile(student);
    setTeacherProfile(null);
    setRole('student');
    return student;
  }

  async function signOut() {
    await clearBackgroundNotificationSession();
    await nativeGoogleSignOut();
    await firebaseSignOut(auth);
    setRole(null);
    setTeacherProfile(null);
    setStudentProfile(null);
  }

  async function refreshProfile() {
    await resolveUserProfile(auth.currentUser);
  }

  const isRootAdmin =
    role === 'teacher' &&
    Boolean(
      (teacherProfile?.email || user?.email || '').trim().toLowerCase() === ROOT_ADMIN_EMAIL
    );
  const isAdmin = role === 'teacher' && (isRootAdmin || teacherProfile?.role === 'admin');
  const canEditQuizzes =
    role === 'teacher' && (isAdmin || teacherProfile?.canEditQuizzes === true);

  return (
    <AuthContext.Provider
      value={{
        authReady,
        user,
        role,
        teacherProfile,
        studentProfile,
        isAdmin,
        isRootAdmin,
        canEditQuizzes,
        signInTeacherWithGoogle,
        signInStudentWithCredentials,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
