export type QuestionType = 'multiple_choice' | 'true_false' | 'short_answer' | 'matching' | 'ordering';

export interface MatchingPair {
  left: string;
  right: string;
}

export type QuestionOptions = string[] | { pairs: MatchingPair[] };

export interface TeacherProfile {
  uid: string;
  email: string;
  name: string;
  photoUrl?: string;
  role: 'teacher' | 'admin';
  active: boolean;
  canEditQuizzes?: boolean;
  createdAt?: unknown;
}

export interface TeacherInvite {
  id: string;
  email: string;
  name: string;
  role: 'teacher' | 'admin';
  active: boolean;
  canEditQuizzes?: boolean;
  addedByUid: string;
  addedByEmail: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface StudentAccount {
  id: string;
  uid: string;
  name: string;
  code: string;
  username: string;
  email: string;
  contactEmail?: string;
  phone?: string;
  subjectTag?: string;
  teacherId: string;
  createdAt?: string;
}

export interface BankQuestion {
  id: string;
  teacherId: string;
  questionText: string;
  questionType: QuestionType;
  options: QuestionOptions;
  correctAnswer: string;
  points: number;
  subject: string;
  createdAt?: string;
}

export interface Quiz {
  id: string;
  teacherId: string;
  title: string;
  subject?: string;
  description?: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  preventScreenshot: boolean;
  preventCopyPaste: boolean;
  showResultsImmediately: boolean;
  isPrivate: boolean;
  isRandomized: boolean;
  maxAttempts: number;
  maxWarnings?: number;
  aiProctoringEnabled?: boolean;
  cameraMicProctoringEnabled?: boolean;
  entryBatchWindowSeconds?: number;
  questionCount?: number;
  totalPoints?: number;
  createdAt?: string;
}

export interface QuizQuestion {
  id: string;
  teacherId: string;
  sourceBankId?: string;
  questionText: string;
  questionType: QuestionType;
  options: QuestionOptions;
  correctAnswer: string;
  points: number;
  subject: string;
  orderIndex: number;
}

export interface Submission {
  id: string;
  quizId: string;
  quizTitle: string;
  quizSubject?: string;
  teacherId: string;
  studentId: string;
  studentName: string;
  studentCode: string;
  score: number;
  totalPoints: number;
  status: 'in_progress' | 'completed' | 'disqualified' | 'reset' | 'archived';
  disqualificationReason?: string;
  warningsCount?: number;
  warningHistory?: string;
  extraChanceCount?: number;
  extraChanceGranted?: boolean;
  startedAt: string;
  completedAt?: string;
}

export interface StudentAnswer {
  id: string;
  submissionId: string;
  questionId: string;
  questionText: string;
  questionType: QuestionType;
  correctAnswer?: string;
  points: number;
  answerText: string;
  isCorrect: boolean;
  pointsEarned: number;
}

export interface TeacherSettings {
  teacherId: string;
  defaultPreventScreenshot: boolean;
  defaultPreventCopyPaste: boolean;
  defaultShowResults: boolean;
  defaultMaxWarnings?: number;
  defaultAiProctoring?: boolean;
  defaultCameraMicProctoring?: boolean;
  defaultEntryBatchWindowSeconds?: number;
  updatedAt?: string;
}

export interface AppNotification {
  id: string;
  teacherId: string;
  senderName: string;
  senderRole: 'teacher' | 'admin';
  title: string;
  body: string;
  subject?: string;
  priority: 'normal' | 'important' | 'urgent';
  targetType: 'all' | 'selected' | 'global_all' | 'global_teachers' | 'global_students';
  targetTeacherKey?: string;
  targetStudentIds: string[];
  createdAt: string;
}

export interface AppRelease {
  platform: 'android';
  latestVersionCode: number;
  latestVersionName: string;
  apkDownloadUrl: string;
  releaseNotes: string;
  forceUpdate: boolean;
  updatedByUid: string;
  updatedAt?: string;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  priority: 'normal' | 'important' | 'urgent';
  type: 'info' | 'warning' | 'update';
  channel: 'production' | 'beta';
  target: 'all' | 'updates' | 'teachers' | 'students';
  actionUrl?: string;
  actionLabel?: string;
  senderName: string;
  senderEmail: string;
  createdByUid: string;
  createdAt: string;
}

export interface ProctorEvaluationResult {
  action: 'allow_call_grace' | 'warn' | 'disqualify';
  severity: 'low' | 'medium' | 'high';
  classification?:
    | 'excuse_network'
    | 'excuse_battery'
    | 'excuse_call'
    | 'active_call'
    | 'intentional_exit'
    | 'multi_tab'
    | 'security_violation';
  message: string;
  reason: string;
}

export interface MediaProctorResult {
  violationDetected: boolean;
  violationType:
    | 'ok'
    | 'camera_blocked'
    | 'no_face'
    | 'multiple_faces'
    | 'phone_or_notes'
    | 'looking_away'
    | 'voice_detected';
  action: 'ok' | 'warn' | 'disqualify';
  severity: 'low' | 'medium' | 'high';
  message: string;
  reason: string;
}

export type LessonVoice = 'Charon' | 'Kore' | 'Puck' | 'Fenrir' | 'Zephyr';

export type LessonAccent = 'sky' | 'teal' | 'amber' | 'indigo' | 'emerald' | 'rose';

export type LessonDiagramType =
  | 'none'
  | 'steps'
  | 'cycle'
  | 'compare'
  | 'timeline'
  | 'hierarchy'
  | 'bars'
  | 'equation';

export type LessonVisualIcon =
  | 'lightbulb'
  | 'briefcase'
  | 'flask'
  | 'gear'
  | 'compass'
  | 'chart'
  | 'shield'
  | 'layers'
  | 'heart'
  | 'rocket'
  | 'scale'
  | 'cpu';

export interface LessonDiagramItem {
  label: string;
  detail?: string;
  value?: number;
}

export interface LessonRealWorldScenario {
  context: string;
  situation: string;
  outcome: string;
}

export interface LessonSlide {
  title: string;
  bulletPoints: string[];
  keyConcept: string;
  narrationScript: string;
  visualAccent: LessonAccent;
  suggestedDurationSec: number;
  diagramType?: LessonDiagramType;
  diagramTitle?: string;
  diagramItems?: LessonDiagramItem[];
  realWorldScenario?: LessonRealWorldScenario;
  visualIcon?: LessonVisualIcon;
  sceneSvg?: string;
}

export type LessonSourceType = 'ai_slides' | 'youtube' | 'google_drive';

export interface EducationalLesson {
  id: string;
  teacherId: string;
  teacherName: string;
  title: string;
  subject: string;
  summary: string;
  voice: LessonVoice;
  status: 'draft' | 'published';
  sourceType?: LessonSourceType;
  externalVideoUrl?: string;
  externalVideoId?: string;
  slides: LessonSlide[];
  durationEstimateSeconds: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface AccountRecoveryRequest {
  id: string;
  requestCode: string;
  fullName: string;
  studentCode?: string;
  contactInfo?: string;
  channel: 'production' | 'beta';
  status: 'pending' | 'resolved' | 'rejected';
  adminReply?: string;
  resolvedByUid?: string;
  createdAt?: string;
  resolvedAt?: string;
}
