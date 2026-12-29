import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Video,
  Upload,
  Sparkles,
  Loader2,
  Trash2,
  Edit3,
  Send,
  Save,
  Eye,
  CheckCircle2,
  AlertCircle,
  Clock,
  FileText,
  Plus,
  X,
  Lock,
  Globe2,
  Image as ImageIcon,
  RefreshCw,
  Link2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { auth } from '../lib/firebase';
import {
  describeNetworkApiError,
  describeUnreachableApiError,
  resolveApiUrl,
} from '../lib/api';
import {
  createAppNotification,
  createEducationalLesson,
  deleteEducationalLesson,
  fetchLessonsForTeacher,
  updateEducationalLesson,
} from '../lib/firestoreService';
import { formatDurationArabic } from '../lib/utils';
import { sanitizeSceneSvg, sceneSvgToDataUrl } from '../lib/sceneSvg';
import { getExternalVideoLabel, parseExternalVideoUrl } from '../lib/videoEmbed';
import {
  EducationalLesson,
  LessonAccent,
  LessonDiagramItem,
  LessonDiagramType,
  LessonSlide,
  LessonVoice,
} from '../types';
import { LessonVideoPlayer } from './LessonVideoPlayer';
import { ExternalVideoPlayer, SafeInAppVideoFrame } from './ExternalVideoPlayer';
import { subscribeNativeBackButton } from '../lib/capacitorBridge';

const DIAGRAM_OPTIONS: Array<{ id: LessonDiagramType; label: string }> = [
  { id: 'none', label: 'بدون رسم توضيحي' },
  { id: 'steps', label: 'خطوات متسلسلة' },
  { id: 'cycle', label: 'دورة مستمرة' },
  { id: 'compare', label: 'مقارنة جنب لجنب' },
  { id: 'timeline', label: 'خط زمني' },
  { id: 'hierarchy', label: 'هيكل هرمي' },
  { id: 'bars', label: 'رسم بياني بالأعمدة' },
  { id: 'equation', label: 'معادلة بصرية (سبب + نتيجة)' },
];

const VOICE_OPTIONS: Array<{ id: LessonVoice; label: string; hint: string }> = [
  { id: 'Charon', label: 'صوت معلم هادئ (Charon)', hint: 'واضح وعميق للشرح العلمي' },
  { id: 'Kore', label: 'صوت معلمة دافئ (Kore)', hint: 'مريح وسلس للمواد الأدبية واللغات' },
  { id: 'Puck', label: 'صوت حيوي ونشيط (Puck)', hint: 'مناسب للمراجعات السريعة' },
  { id: 'Fenrir', label: 'صوت جهوري رسمي (Fenrir)', hint: 'ممتاز للتركيز والتنبيهات' },
  { id: 'Zephyr', label: 'صوت لطيف ومبسط (Zephyr)', hint: 'مناسب لتبسيط المفاهيم الأولى' },
];

const ACCENT_OPTIONS: Array<{ id: LessonAccent; label: string }> = [
  { id: 'sky', label: 'أزرق' },
  { id: 'teal', label: 'فيروزي' },
  { id: 'indigo', label: 'نيلي' },
  { id: 'amber', label: 'ذهبي' },
  { id: 'emerald', label: 'زمردي' },
  { id: 'rose', label: 'وردي' },
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('READ_FAILED'));
    reader.readAsDataURL(file);
  });
}

export function AiLessonStudio() {
  const { teacherProfile } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Studio mode: AI slide generation vs external link-only video (YouTube / Google Drive)
  const [studioMode, setStudioMode] = useState<'ai' | 'link'>('ai');

  // External link-only video inputs
  const [linkUrl, setLinkUrl] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [linkSubject, setLinkSubject] = useState('');
  const [linkSummary, setLinkSummary] = useState('');
  const [linkDurationMin, setLinkDurationMin] = useState('');
  const [editingLinkId, setEditingLinkId] = useState<string | null>(null);
  const [savingLink, setSavingLink] = useState(false);

  // Generation inputs
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState('');
  const [subjectInput, setSubjectInput] = useState('');
  const [slideCount, setSlideCount] = useState(6);
  const [voice, setVoice] = useState<LessonVoice>('Charon');
  const [instructions, setInstructions] = useState('');
  const [includeVisuals, setIncludeVisuals] = useState(true);
  const [generateAiScenes, setGenerateAiScenes] = useState(true);
  const [workContext, setWorkContext] = useState('');
  const [generating, setGenerating] = useState(false);
  const [sceneProgress, setSceneProgress] = useState<{ done: number; total: number } | null>(null);
  const [regeneratingSlideIdx, setRegeneratingSlideIdx] = useState<number | null>(null);

  // Active editor state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonSubject, setLessonSubject] = useState('');
  const [lessonSummary, setLessonSummary] = useState('');
  const [slides, setSlides] = useState<LessonSlide[]>([]);
  const [saving, setSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  // Saved lessons list
  const [lessons, setLessons] = useState<EducationalLesson[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [playingLesson, setPlayingLesson] = useState<EducationalLesson | null>(null);

  // Feedback
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (teacherProfile?.uid) {
      void loadLessons(teacherProfile.uid);
    }
  }, [teacherProfile?.uid]);

  async function loadLessons(teacherId: string) {
    setLoadingList(true);
    try {
      // Strict per-teacher isolation inside workspace
      const data = await fetchLessonsForTeacher(teacherId, false);
      setLessons(data);
    } catch {
      setFeedback({ type: 'error', text: 'تعذر تحميل قائمة الدروس الحالية.' });
    } finally {
      setLoadingList(false);
    }
  }

  function handleFilePick(file: File | null) {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setFeedback({ type: 'error', text: 'حجم الملف أكبر من الحد المسموح (20 ميجابايت).' });
      return;
    }
    setSelectedFile(file);
    setFeedback(null);
  }

  async function handleGenerate() {
    if (!selectedFile && !rawText.trim()) {
      setFeedback({ type: 'error', text: 'يرجى رفع ملف درس أو لصق النص أولاً.' });
      return;
    }

    setGenerating(true);
    setFeedback(null);
    try {
      const user = auth.currentUser;
      if (!user) {
        setFeedback({ type: 'error', text: 'يرجى إعادة تسجيل الدخول بحساب المعلم.' });
        return;
      }
      const idToken = await user.getIdToken();
      let base64Data = '';
      if (selectedFile) {
        base64Data = await fileToBase64(selectedFile);
      }

      const apiEndpoint = await resolveApiUrl('/api/ai/lesson-generate');
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 55_000);

      let resp: Response;
      try {
        resp = await fetch(apiEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            fileName: selectedFile?.name || '',
            mimeType: selectedFile?.type || '',
            base64Data,
            rawTextContent: rawText.trim(),
            defaultSubject: subjectInput.trim() || 'عام',
            slideCount,
            instructions: instructions.trim(),
            includeVisuals,
            workContext: workContext.trim(),
          }),
        });
      } finally {
        window.clearTimeout(timeoutId);
      }

      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setFeedback({
          type: 'error',
          text: describeUnreachableApiError('خدمة توليد فيديوهات الشرح', resp.status),
        });
        return;
      }

      let data: {
        error?: string;
        lesson?: {
          title: string;
          subject: string;
          summary: string;
          slides: LessonSlide[];
        };
      } = {};
      try {
        data = (await resp.json()) as typeof data;
      } catch {
        setFeedback({
          type: 'error',
          text: describeUnreachableApiError('خدمة توليد فيديوهات الشرح', resp.status),
        });
        return;
      }

      if (!resp.ok || !data.lesson) {
        setFeedback({
          type: 'error',
          text: data.error || 'تعذر تحويل الملف إلى درس تعليمي. حاول مرة أخرى.',
        });
        return;
      }

      const initialSlides = data.lesson.slides;
      setEditingId(null);
      setLessonTitle(data.lesson.title);
      setLessonSubject(data.lesson.subject);
      setLessonSummary(data.lesson.summary);
      setSlides(initialSlides);
      setPreviewOpen(true);

      if (generateAiScenes && initialSlides.length > 0) {
        setFeedback({
          type: 'success',
          text: 'تم تفريغ الملف! جاري الآن رسم مشاهد واقعية بالذكاء الاصطناعي لكل شريحة تلقائياً...',
        });
        void generateAllScenes(initialSlides, data.lesson.subject, idToken);
      } else {
        setFeedback({
          type: 'success',
          text: 'تم تفريغ الملف وتحويله إلى فيديو تعليمي باللغة العربية! يمكنك مراجعته وتعديله ثم نشره لطلابك.',
        });
      }
    } catch (err: unknown) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      setFeedback({
        type: 'error',
        text: isTimeout
          ? 'استغرقت معالجة الملف وقتاً أطول من المعتاد. حاول تقسيم الملف أو تقليل عدد الشرائح ثم أعد المحاولة.'
          : describeNetworkApiError('خدمة توليد فيديوهات الشرح'),
      });
    } finally {
      setGenerating(false);
    }
  }

  async function requestSceneSvg(
    slide: LessonSlide,
    subject: string,
    idToken: string
  ): Promise<{ svg: string; error?: string }> {
    const endpoint = await resolveApiUrl('/api/ai/lesson-scene');
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 40_000);
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          title: slide.title,
          subject,
          keyConcept: slide.keyConcept,
          bulletPoints: slide.bulletPoints,
          visualAccent: slide.visualAccent,
          workContext: workContext.trim(),
          realWorldScenario: slide.realWorldScenario || null,
        }),
      });
      const ct = resp.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        return {
          svg: '',
          error: describeUnreachableApiError('خدمة رسم المشاهد الواقعية', resp.status),
        };
      }
      const payload = (await resp.json()) as { sceneSvg?: string; error?: string };
      if (!resp.ok) {
        return {
          svg: '',
          error: payload.error || 'تعذر رسم مشهد جديد حالياً. يرجى المحاولة مرة أخرى.',
        };
      }
      const clean = payload.sceneSvg ? sanitizeSceneSvg(payload.sceneSvg) : '';
      return clean
        ? { svg: clean }
        : { svg: '', error: 'لم يرجع الخادم رسماً صالحاً. حاول مرة أخرى.' };
    } catch (err: unknown) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      return {
        svg: '',
        error: isTimeout
          ? 'استغرق رسم المشهد وقتاً أطول من المعتاد. اضغط إعادة المحاولة.'
          : describeNetworkApiError('خدمة رسم المشاهد الواقعية'),
      };
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  async function generateAllScenes(
    targetSlides: LessonSlide[],
    subject: string,
    idToken: string
  ) {
    setSceneProgress({ done: 0, total: targetSlides.length });
    let generatedCount = 0;
    let doneCount = 0;

    // Run in batches of 2 so preview stays responsive and avoids rate bursts
    for (let i = 0; i < targetSlides.length; i += 2) {
      const batch = targetSlides.slice(i, i + 2).map((slide, offset) => ({
        index: i + offset,
        slide,
      }));
      const results = await Promise.all(
        batch.map(async ({ index, slide }) => {
          const { svg } = await requestSceneSvg(slide, subject, idToken);
          doneCount += 1;
          setSceneProgress({ done: doneCount, total: targetSlides.length });
          return { index, svg };
        })
      );

      for (const { index, svg } of results) {
        if (svg) {
          generatedCount += 1;
          setSlides((prev) =>
            prev.map((s, idx) => (idx === index ? { ...s, sceneSvg: svg } : s))
          );
        }
      }
    }

    setSceneProgress(null);
    if (generatedCount > 0) {
      setFeedback({
        type: 'success',
        text: `تم تجهيز الفيديو التعليمي ورسم ${generatedCount} من ${targetSlides.length} مشاهد واقعية بالذكاء الاصطناعي بنجاح!`,
      });
    } else {
      setFeedback({
        type: 'success',
        text: 'تم إنشاء الفيديو التعليمي بنجاح! يمكنك الضغط على «توليد مشهد واقعي» داخل أي شريحة لرسم مشهدها.',
      });
    }
  }

  async function handleRegenerateSlideScene(idx: number) {
    const slide = slides[idx];
    if (!slide || regeneratingSlideIdx !== null) return;
    setRegeneratingSlideIdx(idx);
    try {
      const user = auth.currentUser;
      if (!user) {
        setFeedback({ type: 'error', text: 'يرجى إعادة تسجيل الدخول بحساب المعلم.' });
        return;
      }
      const idToken = await user.getIdToken();
      const { svg, error } = await requestSceneSvg(
        slide,
        lessonSubject || subjectInput || 'عام',
        idToken
      );
      if (svg) {
        updateSlideField(idx, { sceneSvg: svg });
        setFeedback({
          type: 'success',
          text: `تم رسم مشهد واقعي جديد للشريحة ${idx + 1}.`,
        });
      } else {
        setFeedback({
          type: 'error',
          text: error || 'تعذر رسم مشهد جديد حالياً. يرجى المحاولة مرة أخرى.',
        });
      }
    } finally {
      setRegeneratingSlideIdx(null);
    }
  }

  function updateSlideField(idx: number, patch: Partial<LessonSlide>) {
    setSlides((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  }

  function updateBullet(slideIdx: number, bulletIdx: number, value: string) {
    setSlides((prev) =>
      prev.map((s, i) => {
        if (i !== slideIdx) return s;
        const next = [...s.bulletPoints];
        next[bulletIdx] = value;
        return { ...s, bulletPoints: next };
      })
    );
  }

  function updateDiagramItem(
    slideIdx: number,
    itemIdx: number,
    patch: Partial<LessonDiagramItem>
  ) {
    setSlides((prev) =>
      prev.map((s, i) => {
        if (i !== slideIdx) return s;
        const items = [...(s.diagramItems || [])];
        if (!items[itemIdx]) return s;
        items[itemIdx] = { ...items[itemIdx], ...patch };
        return { ...s, diagramItems: items };
      })
    );
  }

  function addDiagramItem(slideIdx: number) {
    setSlides((prev) =>
      prev.map((s, i) => {
        if (i !== slideIdx) return s;
        const items = [...(s.diagramItems || [])];
        if (items.length >= 5) return s;
        items.push({ label: `عنصر ${items.length + 1}`, detail: '', value: 60 });
        return { ...s, diagramItems: items };
      })
    );
  }

  function removeDiagramItem(slideIdx: number, itemIdx: number) {
    setSlides((prev) =>
      prev.map((s, i) => {
        if (i !== slideIdx) return s;
        const items = (s.diagramItems || []).filter((_, idx) => idx !== itemIdx);
        return { ...s, diagramItems: items };
      })
    );
  }

  function updateScenario(
    slideIdx: number,
    patch: Partial<{ context: string; situation: string; outcome: string }>
  ) {
    setSlides((prev) =>
      prev.map((s, i) => {
        if (i !== slideIdx) return s;
        const current = s.realWorldScenario || { context: '', situation: '', outcome: '' };
        return { ...s, realWorldScenario: { ...current, ...patch } };
      })
    );
  }

  function addSlide() {
    if (slides.length >= 10) return;
    setSlides((prev) => [
      ...prev,
      {
        title: `شريحة جديدة ${prev.length + 1}`,
        bulletPoints: ['نقطة رئيسية في الشرح'],
        keyConcept: '',
        narrationScript: 'في هذه الشريحة نوضح النقطة التالية بشكل مبسط.',
        visualAccent: 'sky',
        suggestedDurationSec: 15,
      },
    ]);
  }

  function removeSlide(idx: number) {
    if (slides.length <= 1) return;
    setSlides((prev) => prev.filter((_, i) => i !== idx));
  }

  async function notifyTeacherStudents(title: string, subject: string) {
    if (!teacherProfile) return;
    try {
      await createAppNotification({
        teacherId: teacherProfile.uid,
        senderName: teacherProfile.name,
        senderRole: teacherProfile.role,
        title: `درس فيديو جديد: ${title}`.slice(0, 160),
        body: `نشر لك معلمك فيديو شرح تعليمي جديد باللغة العربية في مادة (${subject}). يمكنك مشاهدته الآن من حسابك!`,
        subject,
        priority: 'normal',
        targetType: 'all',
        targetStudentIds: [],
      });
    } catch {
      // Do not fail lesson publishing if notification fails
    }
  }

  async function handleSaveLesson(status: 'draft' | 'published') {
    if (!teacherProfile || slides.length === 0) return;
    if (!lessonTitle.trim()) {
      setFeedback({ type: 'error', text: 'يرجى إدخال عنوان للدرس قبل الحفظ.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const cleanTitle = lessonTitle.trim();
      const cleanSubject = lessonSubject.trim() || 'عام';
      const cleanSummary = lessonSummary.trim();

      if (editingId) {
        const previous = lessons.find((l) => l.id === editingId);
        await updateEducationalLesson(editingId, {
          title: cleanTitle,
          subject: cleanSubject,
          summary: cleanSummary,
          voice,
          status,
          slides,
        });
        if (status === 'published' && previous?.status !== 'published') {
          await notifyTeacherStudents(cleanTitle, cleanSubject);
        }
      } else {
        await createEducationalLesson({
          teacherId: teacherProfile.uid,
          teacherName: teacherProfile.name,
          title: cleanTitle,
          subject: cleanSubject,
          summary: cleanSummary,
          voice,
          status,
          slides,
        });
        if (status === 'published') {
          await notifyTeacherStudents(cleanTitle, cleanSubject);
        }
      }

      await loadLessons(teacherProfile.uid);
      setFeedback({
        type: 'success',
        text:
          status === 'published'
            ? 'تم نشر فيديو الشرح لطلابك فقط وإرسال إشعار لهم بنجاح!'
            : 'تم حفظ الدرس كمسودة خاصة بك فقط.',
      });
      setEditingId(null);
      setLessonTitle('');
      setLessonSubject('');
      setLessonSummary('');
      setSlides([]);
      setPreviewOpen(false);
      setSelectedFile(null);
      setRawText('');
    } catch {
      setFeedback({ type: 'error', text: 'تعذر حفظ الدرس. يرجى المحاولة مجدداً.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePublish(lesson: EducationalLesson) {
    if (!teacherProfile) return;
    const nextStatus: 'draft' | 'published' = lesson.status === 'published' ? 'draft' : 'published';
    try {
      await updateEducationalLesson(lesson.id, { status: nextStatus });
      if (nextStatus === 'published') {
        await notifyTeacherStudents(lesson.title, lesson.subject);
      }
      await loadLessons(teacherProfile.uid);
      setFeedback({
        type: 'success',
        text:
          nextStatus === 'published'
            ? 'تم نشر الفيديو لطلابك وإرسال إشعار لهم.'
            : 'تم تحويل الفيديو إلى مسودة وإخفاؤه عن الطلاب.',
      });
    } catch {
      setFeedback({ type: 'error', text: 'تعذر تغيير حالة النشر.' });
    }
  }

  async function handleDelete(lesson: EducationalLesson) {
    if (!teacherProfile) return;
    if (!confirm(`هل أنت متأكد من حذف فيديو الشرح "${lesson.title}"؟`)) return;
    try {
      await deleteEducationalLesson(lesson.id);
      if (playingLesson?.id === lesson.id) setPlayingLesson(null);
      await loadLessons(teacherProfile.uid);
      setFeedback({ type: 'success', text: 'تم حذف الدرس بنجاح.' });
    } catch {
      setFeedback({ type: 'error', text: 'تعذر حذف الدرس حالياً.' });
    }
  }

  async function handleSaveLinkLesson(status: 'draft' | 'published') {
    if (!teacherProfile) return;
    const parsed = parseExternalVideoUrl(linkUrl);
    if (!parsed) {
      setFeedback({
        type: 'error',
        text: 'يرجى لصق رابط فيديو صحيح من YouTube أو Google Drive (تأكد أنه رابط ملف فيديو وليس مجلد).',
      });
      return;
    }
    if (!linkTitle.trim()) {
      setFeedback({ type: 'error', text: 'يرجى إدخال عنوان للفيديو قبل الحفظ.' });
      return;
    }

    const minutesNum = Number(linkDurationMin);
    const durationSec =
      Number.isFinite(minutesNum) && minutesNum > 0
        ? Math.max(60, Math.min(86400, Math.round(minutesNum * 60)))
        : 600;

    setSavingLink(true);
    setFeedback(null);
    try {
      const cleanTitle = linkTitle.trim();
      const cleanSubject = linkSubject.trim() || 'عام';
      const cleanSummary = linkSummary.trim();

      if (editingLinkId) {
        const previous = lessons.find((l) => l.id === editingLinkId);
        await updateEducationalLesson(editingLinkId, {
          title: cleanTitle,
          subject: cleanSubject,
          summary: cleanSummary,
          status,
          sourceType: parsed.sourceType,
          externalVideoUrl: parsed.normalizedUrl,
          durationEstimateSeconds: durationSec,
        });
        if (status === 'published' && previous?.status !== 'published') {
          await notifyTeacherStudents(cleanTitle, cleanSubject);
        }
      } else {
        await createEducationalLesson({
          teacherId: teacherProfile.uid,
          teacherName: teacherProfile.name,
          title: cleanTitle,
          subject: cleanSubject,
          summary: cleanSummary,
          voice: 'Charon',
          status,
          sourceType: parsed.sourceType,
          externalVideoUrl: parsed.normalizedUrl,
          durationEstimateSeconds: durationSec,
          slides: [],
        });
        if (status === 'published') {
          await notifyTeacherStudents(cleanTitle, cleanSubject);
        }
      }

      await loadLessons(teacherProfile.uid);
      setEditingLinkId(null);
      setLinkUrl('');
      setLinkTitle('');
      setLinkSubject('');
      setLinkSummary('');
      setLinkDurationMin('');
      setFeedback({
        type: 'success',
        text:
          status === 'published'
            ? `تم نشر رابط فيديو (${getExternalVideoLabel(parsed.sourceType)}) لطلابك وإرسال إشعار لهم بنجاح دون تخزين الفيديو في قاعدة البيانات!`
            : 'تم حفظ رابط الفيديو كمسودة خاصة بك فقط.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'تعذر حفظ رابط الفيديو حالياً.',
      });
    } finally {
      setSavingLink(false);
    }
  }

  function handleEditExisting(lesson: EducationalLesson) {
    if (lesson.sourceType === 'youtube' || lesson.sourceType === 'google_drive') {
      setStudioMode('link');
      setEditingLinkId(lesson.id);
      setLinkUrl(lesson.externalVideoUrl || '');
      setLinkTitle(lesson.title);
      setLinkSubject(lesson.subject);
      setLinkSummary(lesson.summary);
      setLinkDurationMin(
        lesson.durationEstimateSeconds > 0
          ? String(Math.max(1, Math.round(lesson.durationEstimateSeconds / 60)))
          : ''
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setStudioMode('ai');
    setEditingId(lesson.id);
    setLessonTitle(lesson.title);
    setLessonSubject(lesson.subject);
    setLessonSummary(lesson.summary);
    setVoice(lesson.voice);
    setSlides(
      lesson.slides.map((s) => ({
        ...s,
        bulletPoints: [...s.bulletPoints],
        diagramItems: s.diagramItems ? s.diagramItems.map((it) => ({ ...it })) : undefined,
        realWorldScenario: s.realWorldScenario ? { ...s.realWorldScenario } : undefined,
      }))
    );
    setPreviewOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const parsedLinkPreview = linkUrl.trim() ? parseExternalVideoUrl(linkUrl) : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="glass-panel rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-12 h-12 rounded-2xl bg-[#E85D3F]/15 text-[#E85D3F] flex items-center justify-center shrink-0">
            <Video className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
              استوديو الفيديو التعليمي الذكي
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              ارفع ملف الدرس (PDF أو صورة أو Word أو نص) وسيقوم المساعد الشخصي بتفريغه وتحويله إلى
              فيديو شرح عربي بالصوت والصورة يصل إلى طلابك أنت فقط.
            </p>
          </div>
        </div>
        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-surface text-[11px] font-bold text-[#5B5B63] dark:text-[#B8F25A] shrink-0 self-start">
          <Lock className="w-3.5 h-3.5" />
          معزول لكل معلم وطلابه فقط
        </div>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-2xl border flex items-start gap-2.5 text-sm font-bold ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          )}
          <span className="flex-1">{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="إغلاق الرسالة">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Mode Switcher: AI Video vs External Link (YouTube / Google Drive) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setStudioMode('ai')}
          className={`flex items-center justify-center gap-2.5 px-4 py-3.5 rounded-2xl border text-sm font-extrabold transition-colors ${
            studioMode === 'ai'
              ? 'bg-[#E85D3F] border-[#E85D3F] text-white shadow-sm'
              : 'glass-surface border-black/[0.06] dark:border-white/[0.10] text-slate-700 dark:text-slate-200 hover:border-[#E85D3F]/40'
          }`}
        >
          <Sparkles className="w-4 h-4 shrink-0" />
          <span>توليد فيديو من ملف (AI)</span>
        </button>
        <button
          type="button"
          onClick={() => setStudioMode('link')}
          className={`flex items-center justify-center gap-2.5 px-4 py-3.5 rounded-2xl border text-sm font-extrabold transition-colors ${
            studioMode === 'link'
              ? 'bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] border-[#141416] dark:border-[#B8F25A] shadow-sm'
              : 'glass-surface border-black/[0.06] dark:border-white/[0.10] text-slate-700 dark:text-slate-200 hover:border-[#E85D3F]/40'
          }`}
        >
          <Link2 className="w-4 h-4 shrink-0" />
          <span>إضافة فيديو برابط (YouTube / Google Drive)</span>
        </button>
      </div>

      {/* External Link-Only Video Form (Zero DB media storage — supports long videos!) */}
      {studioMode === 'link' && (
        <div className="glass-panel rounded-3xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-base font-extrabold text-slate-900 dark:text-white">
              <Link2 className="w-5 h-5 text-[#E85D3F]" />
              <span>
                {editingLinkId
                  ? 'تعديل فيديو الرابط الخارجي'
                  : 'إضافة فيديو طويل برابط YouTube أو Google Drive'}
              </span>
            </div>
            {editingLinkId && (
              <button
                type="button"
                onClick={() => {
                  setEditingLinkId(null);
                  setLinkUrl('');
                  setLinkTitle('');
                  setLinkSubject('');
                  setLinkSummary('');
                  setLinkDurationMin('');
                }}
                className="text-xs font-bold text-slate-500 hover:text-red-500 inline-flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5" />
                إلغاء التعديل
              </button>
            )}
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-[#E85D3F]/10 dark:bg-[#B8F25A]/10 border border-[#E85D3F]/25 rounded-2xl p-3.5">
            يتم حفظ <strong>الرابط فقط</strong> داخل قاعدة البيانات (حجم أقل من 1 كيلوبايت!) وتشغيل الفيديو مباشرة داخل التطبيق، مما يسمح لك بإضافة محاضرات وفيديوهات طويلة جداً (ساعة أو ساعتين أو أكثر) بدون أي استهلاك لمساحة التخزين.
          </p>

          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
              رابط الفيديو (YouTube أو Google Drive) *
            </label>
            <input
              type="url"
              dir="ltr"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=...  أو  https://drive.google.com/file/d/.../view"
              className="glass-input w-full rounded-xl px-3.5 py-3 text-sm text-left"
            />
            {linkUrl.trim() && (
              parsedLinkPreview ? (
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 pt-1">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    تم التعرّف على الرابط بنجاح ({getExternalVideoLabel(parsedLinkPreview.sourceType)})
                  </span>
                </div>
              ) : (
                <p className="text-xs font-bold text-amber-600 dark:text-amber-400 pt-1">
                  الرابط غير مدعوم حالياً. يرجى لصق رابط فيديو مباشر من YouTube (youtube.com / youtu.be) أو ملف فيديو من Google Drive (drive.google.com/file/d/...).
                </p>
              )
            )}
          </div>

          {/* Live Embed Preview */}
          {parsedLinkPreview && (
            <div className="space-y-2">
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                معاينة التشغيل داخل التطبيق:
              </p>
              <div className="relative w-full max-w-2xl aspect-video rounded-2xl overflow-hidden bg-black border border-white/15">
                <SafeInAppVideoFrame
                  embedUrl={parsedLinkPreview.embedUrl}
                  title="معاينة الفيديو داخل المنصة"
                  isDrive={parsedLinkPreview.sourceType === 'google_drive'}
                />
              </div>
              {parsedLinkPreview.sourceType === 'google_drive' && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 font-semibold">
                  مهم جداً لروابط Google Drive: افتح إعدادات مشاركة الفيديو في Drive واجعل الصلاحية «أي شخص لديه الرابط — عارض» حتى يظهر للطلاب بدون طلب إذن.
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                عنوان الدرس / الفيديو *
              </label>
              <input
                type="text"
                value={linkTitle}
                onChange={(e) => setLinkTitle(e.target.value)}
                placeholder="مثال: المحاضرة الأولى — شرح كامل للوحدة الكهربائية"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                المادة الدراسية
              </label>
              <input
                type="text"
                value={linkSubject}
                onChange={(e) => setLinkSubject(e.target.value)}
                placeholder="مثال: الفيزياء / الكهرباء"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                وصف أو ملاحظات للطلاب (اختياري)
              </label>
              <textarea
                rows={2}
                value={linkSummary}
                onChange={(e) => setLinkSummary(e.target.value)}
                placeholder="ملخص سريع لما سيتعلمه الطالب من الفيديو أو أهم النقاط..."
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                مدة الفيديو بالدقائق (اختياري)
              </label>
              <input
                type="number"
                min={1}
                max={1440}
                value={linkDurationMin}
                onChange={(e) => setLinkDurationMin(e.target.value)}
                placeholder="مثال: 90"
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm tabular-nums"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-black/[0.06] dark:border-white/[0.10]">
            <button
              type="button"
              onClick={() => void handleSaveLinkLesson('published')}
              disabled={savingLink || !parsedLinkPreview || !linkTitle.trim()}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] hover:bg-[#26262B] dark:hover:bg-[#a6e047] text-sm font-extrabold disabled:opacity-50 transition-colors"
            >
              {savingLink ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>نشر لطلابي وإرسال إشعار</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSaveLinkLesson('draft')}
              disabled={savingLink || !parsedLinkPreview || !linkTitle.trim()}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl glass-surface text-slate-800 dark:text-slate-100 text-sm font-bold hover:border-[#E85D3F]/40 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>حفظ كمسودة خاصة</span>
            </button>
          </div>
        </div>
      )}

      {/* Upload & Generate Panel */}
      {studioMode === 'ai' && (
      <div className="glass-panel rounded-3xl p-6 space-y-5">
        <div className="flex items-center gap-2 text-base font-extrabold text-slate-900 dark:text-white">
          <Sparkles className="w-5 h-5 text-[#E85D3F]" />
          <span>تحويل ملف أو نص إلى فيديو تعليمي بالعربية</span>
        </div>

        <div
          onClick={() => fileInputRef.current?.click()}
          className="cursor-pointer rounded-2xl border-2 border-dashed border-[#E85D3F]/35 hover:border-[#E85D3F] bg-[#E85D3F]/5 p-6 text-center transition-colors space-y-2"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.docx,.xlsx,.xls,.csv,.txt,.md"
            className="hidden"
            onChange={(e) => handleFilePick(e.target.files?.[0] || null)}
          />
          <Upload className="w-8 h-8 mx-auto text-[#E85D3F]" />
          {selectedFile ? (
            <div className="space-y-1">
              <p className="font-extrabold text-sm text-slate-900 dark:text-white">
                {selectedFile.name}
              </p>
              <p className="text-xs text-slate-500 tabular-nums">
                {(selectedFile.size / 1024 / 1024).toFixed(2)} ميجابايت · اضغط لتغيير الملف
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="font-bold text-sm text-slate-800 dark:text-slate-100">
                اضغط لاختيار ملف الدرس (PDF، صور، Word .docx، Excel، CSV، أو نص)
              </p>
              <p className="text-xs text-slate-500">الحد الأقصى لحجم الملف 20 ميجابايت</p>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" />
            أو الصق نص الدرس مباشرة (اختياري مع الملف)
          </label>
          <textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            rows={4}
            placeholder="الصق ملخص الدرس أو الفقرات التي تريد تفريغها وشرحها للطلاب..."
            className="glass-input w-full rounded-2xl p-3.5 text-sm"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300">المادة</label>
            <input
              type="text"
              value={subjectInput}
              onChange={(e) => setSubjectInput(e.target.value)}
              placeholder="مثال: العلوم / الرياضيات"
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
              عدد الشرائح ({slideCount})
            </label>
            <select
              value={slideCount}
              onChange={(e) => setSlideCount(Number(e.target.value))}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold"
            >
              {[4, 5, 6, 7, 8, 9, 10].map((n) => (
                <option key={n} value={n}>
                  {n} شرائح
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
              صوت الشرح العربي
            </label>
            <select
              value={voice}
              onChange={(e) => setVoice(e.target.value as LessonVoice)}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold"
            >
              {VOICE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
              مجال التطبيق العملي / بيئة العمل (اختياري)
            </label>
            <input
              type="text"
              value={workContext}
              onChange={(e) => setWorkContext(e.target.value)}
              placeholder="مثال: موقع هندسي، مستشفى، شركة برمجيات، مصنع، متجر..."
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
              تعليمات إضافية للمساعد (اختياري)
            </label>
            <input
              type="text"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="مثال: بسّط الشرح لطلاب الصف الأول الإعدادي وأضف أمثلة يومية"
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
            />
          </div>
        </div>

        <label className="flex items-start gap-3 p-3.5 rounded-2xl glass-surface border border-[#E85D3F]/25 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeVisuals}
            onChange={(e) => setIncludeVisuals(e.target.checked)}
            className="mt-1 w-4 h-4 accent-[#E85D3F] shrink-0"
          />
          <div className="space-y-0.5">
            <p className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
              إضافة رسومات توضيحية وأشكال ومواقف حقيقية من أرض العمل تلقائياً
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              يرسم المساعد مخططات (خطوات، دورات، مقارنات، أعمدة بيانية، هيكل هرمي) ويربط كل فكرة بموقف واقعي يظهر في الفيديو والملف المحمّل.
            </p>
          </div>
        </label>

        <label className="flex items-start gap-3 p-3.5 rounded-2xl glass-surface border border-emerald-500/25 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={generateAiScenes}
            onChange={(e) => setGenerateAiScenes(e.target.checked)}
            className="mt-1 w-4 h-4 accent-emerald-600 shrink-0"
          />
          <div className="space-y-0.5">
            <p className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
              رسم مشاهد واقعية ملوّنة بالذكاء الاصطناعي لكل شريحة (مجاني)
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              يولّد المساعد مشهداً فيكتورياً واقعياً مخصصاً لكل شريحة (بيئة عمل، موقع هندسي، عيادة، معمل، متجر...) يعمل على النموذج المجاني ويُحفظ بخفة داخل الدرس ويظهر في الفيديو القابل للتحميل.
            </p>
          </div>
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={generating || (!selectedFile && !rawText.trim())}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#E85D3F] hover:bg-[#E85D3F] text-white text-sm font-extrabold disabled:opacity-50 transition-colors"
          >
            {generating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>{generating ? 'جاري تفريغ الملف وإنشاء الدرس...' : 'تفريغ وإنشاء فيديو الشرح'}</span>
          </button>

          {sceneProgress && (
            <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              جاري رسم المشاهد الواقعية ({sceneProgress.done} / {sceneProgress.total})...
            </span>
          )}
        </div>
      </div>
      )}

      {/* Live Preview & Editor */}
      {slides.length > 0 && (
        <div className="glass-panel rounded-3xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              {editingId ? 'تعديل فيديو الشرح' : 'مراجعة وتعديل الدرس قبل النشر'}
            </h2>
            <button
              type="button"
              onClick={() => setPreviewOpen((p) => !p)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl glass-surface text-xs font-bold text-[#D44C2F] dark:text-[#FF7A5C]"
            >
              <Eye className="w-4 h-4" />
              <span>{previewOpen ? 'إخفاء المعاينة' : 'معاينة الفيديو'}</span>
            </button>
          </div>

          {previewOpen && (
            <LessonVideoPlayer
              title={lessonTitle || 'درس تعليمي'}
              subject={lessonSubject || 'عام'}
              teacherName={teacherProfile?.name || 'المعلم'}
              voice={voice}
              slides={slides}
            />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                عنوان الدرس
              </label>
              <input
                type="text"
                value={lessonTitle}
                onChange={(e) => setLessonTitle(e.target.value)}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300">المادة</label>
              <input
                type="text"
                value={lessonSubject}
                onChange={(e) => setLessonSubject(e.target.value)}
                className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm font-bold"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
              ملخص الدرس
            </label>
            <textarea
              rows={2}
              value={lessonSummary}
              onChange={(e) => setLessonSummary(e.target.value)}
              className="glass-input w-full rounded-xl p-3 text-sm"
            />
          </div>

          <div className="space-y-4">
            {slides.map((s, idx) => (
              <div
                key={idx}
                className="glass-surface rounded-2xl p-4 space-y-3 border border-black/[0.06] dark:border-white/[0.10]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#D44C2F] dark:text-[#FF7A5C]">
                    الشريحة {idx + 1}
                  </span>
                  <div className="flex items-center gap-2">
                    <select
                      value={s.visualAccent}
                      onChange={(e) =>
                        updateSlideField(idx, { visualAccent: e.target.value as LessonAccent })
                      }
                      className="glass-input rounded-lg px-2 py-1 text-xs font-bold"
                    >
                      {ACCENT_OPTIONS.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                    {slides.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeSlide(idx)}
                        className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/10"
                        aria-label="حذف الشريحة"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                <input
                  type="text"
                  value={s.title}
                  onChange={(e) => updateSlideField(idx, { title: e.target.value })}
                  placeholder="عنوان الشريحة"
                  className="glass-input w-full rounded-xl px-3 py-2 text-sm font-bold"
                />

                <div className="space-y-2">
                  <p className="text-[11px] font-bold text-slate-500">نقاط العرض على الشاشة:</p>
                  {s.bulletPoints.map((b, bIdx) => (
                    <input
                      key={bIdx}
                      type="text"
                      value={b}
                      onChange={(e) => updateBullet(idx, bIdx, e.target.value)}
                      className="glass-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
                    />
                  ))}
                </div>

                <input
                  type="text"
                  value={s.keyConcept}
                  onChange={(e) => updateSlideField(idx, { keyConcept: e.target.value })}
                  placeholder="الفكرة المحورية (اختياري)"
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs"
                />

                <div className="space-y-1">
                  <p className="text-[11px] font-bold text-slate-500">
                    نص الشرح الصوتي الذي سيقرؤه المعلم الافتراضي:
                  </p>
                  <textarea
                    rows={3}
                    value={s.narrationScript}
                    onChange={(e) => updateSlideField(idx, { narrationScript: e.target.value })}
                    className="glass-input w-full rounded-xl p-2.5 text-xs leading-relaxed"
                  />
                </div>

                {/* Diagram editor */}
                <div className="rounded-xl border border-[#E85D3F]/20 bg-[#E85D3F]/5 p-3 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-[#C9462B] dark:text-[#FF8A6E]">
                        نوع الرسم التوضيحي
                      </label>
                      <select
                        value={s.diagramType || 'none'}
                        onChange={(e) => {
                          const nextType = e.target.value as LessonDiagramType;
                          const patch: Partial<LessonSlide> = { diagramType: nextType };
                          if (nextType !== 'none' && (!s.diagramItems || s.diagramItems.length < 2)) {
                            patch.diagramItems = [
                              { label: 'العنصر الأول', detail: 'شرح مختصر', value: 75 },
                              { label: 'العنصر الثاني', detail: 'شرح مختصر', value: 55 },
                            ];
                          }
                          updateSlideField(idx, patch);
                        }}
                        className="glass-input w-full rounded-lg px-2.5 py-1.5 text-xs font-bold"
                      >
                        {DIAGRAM_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    {s.diagramType && s.diagramType !== 'none' && (
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-[#C9462B] dark:text-[#FF8A6E]">
                          عنوان الرسم التوضيحي
                        </label>
                        <input
                          type="text"
                          value={s.diagramTitle || ''}
                          onChange={(e) => updateSlideField(idx, { diagramTitle: e.target.value })}
                          placeholder="مثال: مراحل التنفيذ في الموقع"
                          className="glass-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    )}
                  </div>

                  {s.diagramType && s.diagramType !== 'none' && (
                    <div className="space-y-2">
                      {(s.diagramItems || []).map((item, dIdx) => (
                        <div key={dIdx} className="grid grid-cols-12 gap-1.5 items-center">
                          <input
                            type="text"
                            value={item.label}
                            onChange={(e) => updateDiagramItem(idx, dIdx, { label: e.target.value })}
                            placeholder="العنوان"
                            className="glass-input col-span-4 rounded-lg px-2 py-1.5 text-xs font-bold"
                          />
                          <input
                            type="text"
                            value={item.detail || ''}
                            onChange={(e) => updateDiagramItem(idx, dIdx, { detail: e.target.value })}
                            placeholder="وصف مختصر"
                            className={`glass-input rounded-lg px-2 py-1.5 text-xs ${
                              s.diagramType === 'bars' ? 'col-span-5' : 'col-span-7'
                            }`}
                          />
                          {s.diagramType === 'bars' && (
                            <input
                              type="number"
                              min={5}
                              max={100}
                              value={item.value ?? 50}
                              onChange={(e) =>
                                updateDiagramItem(idx, dIdx, {
                                  value: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                                })
                              }
                              className="glass-input col-span-2 rounded-lg px-2 py-1.5 text-xs font-mono text-center"
                            />
                          )}
                          {(s.diagramItems || []).length > 2 && (
                            <button
                              type="button"
                              onClick={() => removeDiagramItem(idx, dIdx)}
                              className="col-span-1 flex items-center justify-center p-1 text-red-500 hover:bg-red-500/10 rounded"
                              aria-label="حذف العنصر"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                      {(s.diagramItems || []).length < 5 && (
                        <button
                          type="button"
                          onClick={() => addDiagramItem(idx)}
                          className="text-[11px] font-bold text-[#D44C2F] dark:text-[#FF7A5C] hover:underline inline-flex items-center gap-1"
                        >
                          <Plus className="w-3 h-3" />
                          إضافة عنصر للرسم
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Real-world scenario editor */}
                <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 space-y-2">
                  <p className="text-[11px] font-extrabold text-amber-700 dark:text-amber-300">
                    موقف حقيقي من أرض الواقع / بيئة العمل (اختياري)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={s.realWorldScenario?.context || ''}
                      onChange={(e) => updateScenario(idx, { context: e.target.value })}
                      placeholder="المكان / المجال (مثال: في عيادة / في مصنع)"
                      className="glass-input rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={s.realWorldScenario?.outcome || ''}
                      onChange={(e) => updateScenario(idx, { outcome: e.target.value })}
                      placeholder="النتيجة العملية / الدرس المستفاد"
                      className="glass-input rounded-lg px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={s.realWorldScenario?.situation || ''}
                    onChange={(e) => updateScenario(idx, { situation: e.target.value })}
                    placeholder="وصف مختصر للموقف الحقيقي وكيف تم تطبيق الفكرة عملياً..."
                    className="glass-input w-full rounded-lg p-2 text-xs leading-relaxed"
                  />
                </div>

                {/* AI-generated real-world SVG scene preview & regenerate */}
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-extrabold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5" />
                      المشهد الواقعي المولّد بالذكاء الاصطناعي (مجاني)
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleRegenerateSlideScene(idx)}
                        disabled={regeneratingSlideIdx !== null}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold disabled:opacity-50 transition-colors"
                      >
                        {regeneratingSlideIdx === idx ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3 h-3" />
                        )}
                        {s.sceneSvg ? 'إعادة توليد المشهد' : 'توليد مشهد واقعي'}
                      </button>
                      {s.sceneSvg && (
                        <button
                          type="button"
                          onClick={() => updateSlideField(idx, { sceneSvg: undefined })}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-red-500 hover:bg-red-500/10 text-[11px] font-bold"
                        >
                          <X className="w-3 h-3" />
                          إزالة
                        </button>
                      )}
                    </div>
                  </div>
                  {s.sceneSvg ? (
                    <div className="aspect-video w-full max-w-sm rounded-xl overflow-hidden border border-emerald-500/30 bg-slate-950/60">
                      <img
                        src={sceneSvgToDataUrl(s.sceneSvg)}
                        alt={s.realWorldScenario?.context || s.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      لم يُولَّد مشهد لهذه الشريحة بعد. اضغط على «توليد مشهد واقعي» لرسم موقف عملي مناسب لموضوع الشريحة.
                    </p>
                  )}
                </div>
              </div>
            ))}

            {slides.length < 10 && (
              <button
                type="button"
                onClick={addSlide}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl glass-surface text-xs font-bold text-[#D44C2F] dark:text-[#FF7A5C] hover:border-[#E85D3F]/40"
              >
                <Plus className="w-4 h-4" />
                إضافة شريحة جديدة
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-black/[0.06] dark:border-white/[0.10]">
            <button
              type="button"
              onClick={() => handleSaveLesson('published')}
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] hover:bg-[#26262B] dark:hover:bg-[#a6e047] text-sm font-extrabold disabled:opacity-50 transition-colors"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>نشر لطلابي وإرسال إشعار</span>
            </button>

            <button
              type="button"
              onClick={() => handleSaveLesson('draft')}
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl glass-surface text-slate-800 dark:text-slate-100 text-sm font-bold hover:border-[#E85D3F]/40 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>حفظ كمسودة خاصة</span>
            </button>
          </div>
        </div>
      )}

      {/* Active Playback Modal */}
      {playingLesson &&
        createPortal(
          <LessonPlaybackOverlay
            lesson={playingLesson}
            onClose={() => setPlayingLesson(null)}
          />,
          document.body
        )}

      {/* Saved Lessons List */}
      <div className="glass-panel rounded-3xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
            فيديوهات الشرح الخاصة بك ({lessons.length})
          </h2>
        </div>

        {loadingList ? (
          <div className="py-10 flex items-center justify-center">
            <Loader2 className="w-7 h-7 animate-spin text-[#E85D3F]" />
          </div>
        ) : lessons.length === 0 ? (
          <div className="glass-surface rounded-2xl p-8 text-center text-sm text-slate-500">
            لم تقم بإنشاء أي فيديو شرح بعد. ارفع أول ملف بالأعلى وسيجهزه لك المساعد الذكي فوراً!
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {lessons.map((lesson) => (
              <div
                key={lesson.id}
                className="glass-surface rounded-2xl p-5 space-y-3 flex flex-col justify-between"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-[#E85D3F]/15 text-[#D44C2F] dark:text-[#FF7A5C]">
                        {lesson.subject}
                      </span>
                      {(lesson.sourceType === 'youtube' ||
                        lesson.sourceType === 'google_drive') && (
                        <span
                          className={`inline-flex items-center gap-1 text-[10.5px] font-extrabold px-2 py-0.5 rounded-full ${
                            lesson.sourceType === 'google_drive'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-red-500/15 text-red-600 dark:text-red-300'
                          }`}
                        >
                          <Link2 className="w-3 h-3" />
                          {getExternalVideoLabel(lesson.sourceType)}
                        </span>
                      )}
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full ${
                        lesson.status === 'published'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {lesson.status === 'published' ? (
                        <>
                          <Globe2 className="w-3 h-3" /> منشور لطلابك
                        </>
                      ) : (
                        <>
                          <Lock className="w-3 h-3" /> مسودة خاصة
                        </>
                      )}
                    </span>
                  </div>

                  <h3 className="font-extrabold text-base text-slate-900 dark:text-white leading-snug">
                    {lesson.title}
                  </h3>
                  {lesson.summary && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                      {lesson.summary}
                    </p>
                  )}
                  <div className="flex items-center gap-2 text-[11px] text-slate-500 tabular-nums">
                    <Clock className="w-3.5 h-3.5" />
                    <span>{formatDurationArabic(Math.max(1, Math.round(lesson.durationEstimateSeconds / 60)))}</span>
                    <span>·</span>
                    <span>
                      {lesson.sourceType === 'youtube' || lesson.sourceType === 'google_drive'
                        ? 'فيديو برابط مباشر'
                        : `${lesson.slides.length} شرائح`}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-black/[0.06] dark:border-white/[0.10]">
                  <button
                    type="button"
                    onClick={() => setPlayingLesson(lesson)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#E85D3F] hover:bg-[#E85D3F] text-white text-xs font-bold"
                  >
                    <Video className="w-3.5 h-3.5" />
                    تشغيل
                  </button>
                  <button
                    type="button"
                    onClick={() => handleEditExisting(lesson)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl glass-surface text-xs font-bold text-slate-700 dark:text-slate-200"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    تعديل
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTogglePublish(lesson)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl glass-surface text-xs font-bold text-[#5B5B63] dark:text-[#B8F25A]"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {lesson.status === 'published' ? 'إخفاء عن الطلاب' : 'نشر لطلابي'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(lesson)}
                    className="p-2 rounded-xl text-red-500 hover:bg-red-500/10 ms-auto"
                    aria-label="حذف الفيديو"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function LessonPlaybackOverlay({
  lesson,
  onClose,
}: {
  lesson: EducationalLesson;
  onClose: () => void;
}) {
  useEffect(() => {
    document.body.dataset.itqanModalOpen = 'true';
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const unsubBack = subscribeNativeBackButton(onClose);
    return () => {
      delete document.body.dataset.itqanModalOpen;
      document.body.style.overflow = prevOverflow;
      unsubBack();
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col sm:items-center sm:justify-center bg-[#0B0C0E]/92 backdrop-blur-sm sm:p-6 overflow-hidden"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <div
        className="hidden sm:block fixed inset-0"
        aria-hidden="true"
        onClick={onClose}
      />
      <div className="relative z-10 w-full max-w-4xl flex-1 sm:flex-initial min-h-0 flex flex-col">
        {lesson.sourceType === 'youtube' || lesson.sourceType === 'google_drive' ? (
          <ExternalVideoPlayer
            title={lesson.title}
            subject={lesson.subject}
            teacherName={lesson.teacherName}
            summary={lesson.summary}
            sourceType={lesson.sourceType}
            externalVideoUrl={lesson.externalVideoUrl}
            externalVideoId={lesson.externalVideoId}
            onClose={onClose}
          />
        ) : (
          <LessonVideoPlayer
            title={lesson.title}
            subject={lesson.subject}
            teacherName={lesson.teacherName}
            voice={lesson.voice}
            slides={lesson.slides}
            onClose={onClose}
          />
        )}
      </div>
    </div>
  );
}
