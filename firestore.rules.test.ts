/**
 * Security Rule Verification Specification Tests (Payload-First TDD)
 * Validates that the Dirty Dozen payloads violate the Firestore security rules.
 */

export const DIRTY_DOZEN_CASES = [
  {
    name: '1. Self-Admin Escalation',
    path: '/teachers/user123',
    operation: 'create',
    auth: { uid: 'user123', token: { email: 'attacker@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } } },
    payload: { uid: 'user123', email: 'attacker@gmail.com', name: 'Attacker', role: 'admin', createdAt: 'SERVER_TIME' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '2. Student-to-Teacher Elevation',
    path: '/teachers/student1',
    operation: 'create',
    auth: { uid: 'student1', token: { email: 'student1@student.itqan.app', email_verified: false, firebase: { sign_in_provider: 'password' } } },
    payload: { uid: 'student1', email: 'student1@student.itqan.app', name: 'Student', role: 'teacher', createdAt: 'SERVER_TIME' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '3. Shadow Ghost Field Injection',
    path: '/quizzes/quiz1',
    operation: 'create',
    auth: { uid: 'teacher1', token: { email: 't1@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } } },
    payload: { teacherId: 'teacher1', title: 'Math', startTime: '2026-01-01', endTime: '2026-01-02', durationMinutes: 30, preventScreenshot: true, preventCopyPaste: true, showResultsImmediately: true, isPrivate: false, isRandomized: true, maxAttempts: 1, isOfficialVerified: true, createdAt: 'SERVER_TIME' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '4. Cross-Tenant Student Read',
    path: '/students/studentOfTeacherA',
    operation: 'get',
    auth: { uid: 'teacherB', token: { email: 'tb@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } } },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '5. Student Scraping Question Bank',
    path: '/question_bank',
    operation: 'list',
    auth: { uid: 'student1', token: { email: 's1@student.itqan.app', email_verified: false, firebase: { sign_in_provider: 'password' } } },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '6. Private Quiz Bypass',
    path: '/quizzes/privateQuiz1/questions/q1',
    operation: 'get',
    auth: { uid: 'unassignedStudent', token: { email: 's2@student.itqan.app', email_verified: false, firebase: { sign_in_provider: 'password' } } },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '7. Pre-Completed Submission Spoof',
    path: '/submissions/sub1',
    operation: 'create',
    auth: { uid: 'student1', token: { email: 's1@student.itqan.app', email_verified: false, firebase: { sign_in_provider: 'password' } } },
    payload: { quizId: 'quiz1', quizTitle: 'Math', teacherId: 'teacher1', studentId: 'student1', studentName: 'Ali', studentCode: '101', score: 100, totalPoints: 100, status: 'completed', startedAt: 'SERVER_TIME' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '8. Terminal State Tampering',
    path: '/submissions/completedSub',
    operation: 'update',
    auth: { uid: 'student1', token: { email: 's1@student.itqan.app', email_verified: false, firebase: { sign_in_provider: 'password' } } },
    payload: { status: 'in_progress' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '9. Identity Spoofing on Submission',
    path: '/submissions/sub2',
    operation: 'create',
    auth: { uid: 'student1', token: { email: 's1@student.itqan.app', email_verified: false, firebase: { sign_in_provider: 'password' } } },
    payload: { quizId: 'quiz1', quizTitle: 'Math', teacherId: 'teacher1', studentId: 'student2', studentName: 'Fake', studentCode: '999', score: 0, totalPoints: 10, status: 'in_progress', startedAt: 'SERVER_TIME' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '10. Immutable Field Mutation',
    path: '/submissions/sub1',
    operation: 'update',
    auth: { uid: 'student1', token: { email: 's1@student.itqan.app', email_verified: false, firebase: { sign_in_provider: 'password' } } },
    payload: { teacherId: 'otherTeacher', status: 'completed', score: 10, completedAt: 'SERVER_TIME' },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '11. ID Poisoning',
    path: '/quizzes/bad$id!with*invalid_chars',
    operation: 'create',
    auth: { uid: 'teacher1', token: { email: 't1@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } } },
    expected: 'PERMISSION_DENIED'
  },
  {
    name: '12. Client Timestamp Forgery',
    path: '/students/student99',
    operation: 'create',
    auth: { uid: 'teacher1', token: { email: 't1@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com' } } },
    payload: { uid: 'student99', name: 'Sara', code: 'S99', username: 'sara99', email: 'sara99@student.itqan.app', teacherId: 'teacher1', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED'
  }
];
