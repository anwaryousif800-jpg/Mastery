# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Teacher Identity**: Only verified Google Sign-In users (`email_verified == true` and `sign_in_provider == 'google.com'`) who do NOT have an existing `/students/{uid}` record can create a `/teachers/{uid}` profile, and `role` must be `'teacher'` (only bootstrapped admin `anwaryousif800@gmail.com` has admin privileges).
2. **Student Isolation**: Student documents `/students/{studentId}` contain PII (`email`, `username`, `code`) and can only be created, updated, or deleted by the owning teacher (`teacherId == request.auth.uid`) or admin. Students can only read their own `/students/{uid}` document.
3. **Question Bank Privacy**: `/question_bank/{questionId}` is strictly restricted to the owning teacher (`teacherId == request.auth.uid`) or admin. Students can never read or list the master question bank.
4. **Private Quiz Enforcement**: `/quizzes/{quizId}/questions/{questionId}` and `/submissions` creation require that if `quiz.isPrivate == true`, `/quizzes/{quizId}/assignments/{request.auth.uid}` must exist.
5. **Submission Terminal State Locking**: Students can only create submissions with `status == 'in_progress'`, `score == 0`, `studentId == request.auth.uid`, and `startedAt == request.time`. Once status transitions out of `'in_progress'` to `'completed'` or `'disqualified'`, students can no longer mutate the submission. Only the owning teacher or admin can reset/archive/edit scores afterward.
6. **Temporal Integrity & Path Hardening**: All document IDs are validated via `^[a-zA-Z0-9_\-]+$` (<= 128 chars), all strings enforce bounded `.size()`, and server timestamps enforce `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Admin Escalation**: Creating `/teachers/{uid}` with `role: "admin"` -> `PERMISSION_DENIED`.
2. **Student-to-Teacher Elevation**: A student account creating `/teachers/{studentUid}` -> `PERMISSION_DENIED`.
3. **Shadow Ghost Field Injection**: Creating `/quizzes/{quizId}` with extra `isOfficialVerified: true` -> `PERMISSION_DENIED`.
4. **Cross-Tenant Student Read**: Teacher B reading Teacher A's `/students/{studentId}` -> `PERMISSION_DENIED`.
5. **Student Scraping Question Bank**: Student listing `/question_bank` -> `PERMISSION_DENIED`.
6. **Private Quiz Bypass**: Unassigned student reading `/quizzes/{privateQuizId}/questions/{qId}` -> `PERMISSION_DENIED`.
7. **Pre-Completed Submission Spoof**: Student creating `/submissions/{subId}` with `status: "completed"` and `score: 100` -> `PERMISSION_DENIED`.
8. **Terminal State Tampering**: Student updating a `completed` or `disqualified` submission back to `in_progress` -> `PERMISSION_DENIED`.
9. **Identity Spoofing on Submission**: Student A creating submission with `studentId: "studentB"` -> `PERMISSION_DENIED`.
10. **Immutable Field Mutation**: Updating `startedAt` or `teacherId` on `/submissions/{subId}` -> `PERMISSION_DENIED`.
11. **ID Poisoning**: Creating `/quizzes/invalid$id!with*badchars` or 1.5KB string ID -> `PERMISSION_DENIED`.
12. **Client Timestamp Forgery**: Creating `/students/{id}` with forged `createdAt` in the past instead of `request.time` -> `PERMISSION_DENIED`.
