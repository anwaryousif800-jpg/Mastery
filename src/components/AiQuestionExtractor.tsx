import React, { useState } from 'react';
import { auth } from '../lib/firebase';
import { describeNetworkApiError, describeUnreachableApiError, resolveApiUrl } from '../lib/api';
import { bulkImportBankQuestions } from '../lib/firestoreService';
import { BankQuestion, MatchingPair, QuestionOptions, QuestionType } from '../types';
import {
  Sparkles,
  UploadCloud,
  X,
  FileText,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Trash2,
} from 'lucide-react';

interface ExtractedQuestion {
  selected: boolean;
  questionText: string;
  questionType: QuestionType;
  options: QuestionOptions;
  correctAnswer: string;
  points: number;
  subject: string;
}

interface AiQuestionExtractorProps {
  teacherId: string;
  defaultSubject: string;
  onClose: () => void;
  onImported: () => Promise<void> | void;
}

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB (before client optimization)
// Keep serialized JSON safely below Vercel's 4.5 MB serverless request limit
const MAX_JSON_PAYLOAD_BYTES = Math.floor(3.9 * 1024 * 1024);
const MAX_EXTRACTED_TEXT_CHARS = 120_000;
const TARGET_IMAGE_BASE64_CHARS = Math.floor(2.2 * 1024 * 1024);

function getFileExtension(name: string): string {
  const dotIdx = name.lastIndexOf('.');
  return dotIdx >= 0 ? name.slice(dotIdx).toLowerCase() : '';
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('تعذر قراءة الملف المرفق.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('IMAGE_DECODE_FAILED'));
    };
    img.src = url;
  });
}

async function compressImageForUpload(
  file: File
): Promise<{ base64Data: string; mimeType: string; fileName: string }> {
  try {
    const img = await loadImageElement(file);
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) {
      throw new Error('IMAGE_DECODE_FAILED');
    }

    const attempts = [
      { maxDim: 1600, quality: 0.82 },
      { maxDim: 1280, quality: 0.72 },
      { maxDim: 1024, quality: 0.6 },
    ];

    let bestBase64 = '';
    for (const { maxDim, quality } of attempts) {
      const scale = Math.min(1, maxDim / Math.max(natW, natH));
      const w = Math.max(1, Math.round(natW * scale));
      const h = Math.max(1, Math.round(natH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        canvas.width = 0;
        canvas.height = 0;
        throw new Error('IMAGE_DECODE_FAILED');
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      // Release canvas backing buffer promptly on older mobile WebViews
      canvas.width = 0;
      canvas.height = 0;
      const commaIdx = dataUrl.indexOf(',');
      const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      bestBase64 = b64;
      if (b64.length <= TARGET_IMAGE_BASE64_CHARS) {
        break;
      }
    }

    const safeName = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    return { base64Data: bestBase64, mimeType: 'image/jpeg', fileName: safeName };
  } catch {
    // Graceful fallback for formats WebView cannot decode (e.g. HEIC on some Android builds)
    const raw = await fileToBase64(file);
    return { base64Data: raw, mimeType: file.type || 'image/jpeg', fileName: file.name };
  }
}

async function prepareFilePayload(
  file: File,
  extraText: string
): Promise<{
  fileName: string;
  mimeType: string;
  base64Data: string;
  textContent: string;
}> {
  const ext = getFileExtension(file.name);
  const mime = (file.type || '').toLowerCase();
  const baseText = extraText.trim();

  const combineText = (extracted: string, label: string): string => {
    const clean = extracted.trim().slice(0, MAX_EXTRACTED_TEXT_CHARS);
    if (!clean) {
      throw new Error(`تعذر استخراج نص من ${label}. تأكد من أن الملف غير فارغ أو محمي.`);
    }
    const merged = baseText ? `${baseText}\n\n${clean}` : clean;
    return merged.slice(0, MAX_EXTRACTED_TEXT_CHARS);
  };

  if (ext === '.doc') {
    throw new Error(
      'ملفات .doc القديمة غير مدعومة مباشرة. يرجى حفظ الملف بصيغة .docx أو PDF ثم إعادة المحاولة.'
    );
  }

  // Extract Word (.docx) text client-side so large embedded media never breaches Vercel payload caps
  if (
    ext === '.docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const mammothMod = await import('mammoth');
    const mammoth =
      'extractRawText' in mammothMod
        ? mammothMod
        : (mammothMod as unknown as { default: typeof mammothMod }).default;
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer });
    return {
      fileName: file.name,
      mimeType: 'text/plain',
      base64Data: '',
      textContent: combineText(result.value || '', 'ملف Word'),
    };
  }

  // Extract Excel/CSV text client-side
  if (
    ['.xlsx', '.xls', '.csv'].includes(ext) ||
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv'
  ) {
    const XLSX = await import('xlsx');
    const arrayBuffer = await file.arrayBuffer();
    const wb = XLSX.read(arrayBuffer, { type: 'array' });
    const sheetsText = wb.SheetNames.map(
      (name) => `--- ورقة: ${name} ---\n${XLSX.utils.sheet_to_csv(wb.Sheets[name])}`
    ).join('\n\n');
    return {
      fileName: file.name,
      mimeType: 'text/plain',
      base64Data: '',
      textContent: combineText(sheetsText, 'ملف الجداول'),
    };
  }

  // Read plain text files client-side
  if (
    mime.startsWith('text/') ||
    ['.txt', '.md', '.json', '.html', '.htm', '.rtf'].includes(ext)
  ) {
    const decoded = await file.text();
    return {
      fileName: file.name,
      mimeType: 'text/plain',
      base64Data: '',
      textContent: combineText(decoded, 'الملف النصي'),
    };
  }

  // Compress camera/high-res images client-side before base64 encoding
  if (
    mime.startsWith('image/') ||
    ['.png', '.jpg', '.jpeg', '.webp', '.heic', '.heif'].includes(ext)
  ) {
    const compressed = await compressImageForUpload(file);
    return {
      fileName: compressed.fileName,
      mimeType: compressed.mimeType,
      base64Data: compressed.base64Data,
      textContent: baseText.slice(0, MAX_EXTRACTED_TEXT_CHARS),
    };
  }

  // PDF or other supported binary document
  const rawBase64 = await fileToBase64(file);
  return {
    fileName: file.name,
    mimeType: file.type || 'application/pdf',
    base64Data: rawBase64,
    textContent: baseText.slice(0, MAX_EXTRACTED_TEXT_CHARS),
  };
}

function typeLabel(t: QuestionType): string {
  switch (t) {
    case 'multiple_choice':
      return 'اختيار من متعدد';
    case 'true_false':
      return 'صح أو خطأ';
    case 'matching':
      return 'توصيل';
    case 'ordering':
      return 'ترتيب';
    case 'short_answer':
      return 'إجابة قصيرة';
    default:
      return t;
  }
}

export function AiQuestionExtractor({
  teacherId,
  defaultSubject,
  onClose,
  onImported,
}: AiQuestionExtractorProps) {
  const [file, setFile] = useState<File | null>(null);
  const [textContent, setTextContent] = useState('');
  const [subject, setSubject] = useState(defaultSubject || 'عام');
  const [defaultPoints, setDefaultPoints] = useState(1);
  const [maxQuestions, setMaxQuestions] = useState(20);
  const [extraInstructions, setExtraInstructions] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<ExtractedQuestion[]>([]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setError('');
    const picked = e.target.files?.[0] || null;
    if (!picked) return;
    if (picked.size > MAX_FILE_SIZE_BYTES) {
      setError('حجم الملف أكبر من 20 ميجابايت. يرجى ضغط الملف أو تقسيمه.');
      e.target.value = '';
      return;
    }
    setFile(picked);
  }

  async function handleExtract(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!file && !textContent.trim()) {
      setError('يرجى رفع ملف مذكرة أو لصق نص المحتوى أولاً.');
      return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setError('يرجى إعادة تسجيل الدخول بحساب Google أولاً.');
      return;
    }

    setExtracting(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 62_000);
    try {
      const idToken = await currentUser.getIdToken();
      const prepared = file
        ? await prepareFilePayload(file, textContent)
        : {
            fileName: 'notes.txt',
            mimeType: 'text/plain',
            base64Data: '',
            textContent: textContent.trim().slice(0, MAX_EXTRACTED_TEXT_CHARS),
          };

      const payloadJson = JSON.stringify({
        fileName: prepared.fileName,
        mimeType: prepared.mimeType,
        base64Data: prepared.base64Data,
        textContent: prepared.textContent,
        subject: subject.trim() || 'عام',
        defaultPoints,
        maxQuestions,
        extraInstructions: extraInstructions.trim(),
      });

      const payloadBytes = new Blob([payloadJson]).size;
      if (payloadBytes > MAX_JSON_PAYLOAD_BYTES) {
        const isPdf =
          prepared.mimeType === 'application/pdf' ||
          getFileExtension(prepared.fileName) === '.pdf';
        throw new Error(
          isPdf
            ? 'حجم ملف PDF كبير على خادم التفريغ (يفضل أقل من 2.8 ميجابايت). يرجى ضغط الملف أو تقسيمه لصفحات أقل، أو تصوير الصفحات كصور وسيتم ضغطها تلقائياً.'
            : 'حجم الملف بعد التجهيز كبير جداً على الخادم. يرجى ضغط الملف أو تقسيمه أو نسخ النص ولصقه مباشرة.'
        );
      }

      const endpoint = await resolveApiUrl('/api/ai/extract-questions');
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        signal: controller.signal,
        body: payloadJson,
      });

      const contentType = res.headers.get('content-type') || '';
      const rawText = await res.text().catch(() => '');
      const trimmedText = rawText.trim();
      const looksLikeHtml =
        contentType.includes('text/html') ||
        trimmedText.startsWith('<!') ||
        trimmedText.toLowerCase().startsWith('<html');

      if (looksLikeHtml || res.status === 404 || res.status === 405) {
        throw new Error(describeUnreachableApiError('خادم تفريغ الأسئلة', res.status));
      }

      const data = (
        trimmedText
          ? (() => {
              try {
                return JSON.parse(trimmedText);
              } catch {
                return {};
              }
            })()
          : {}
      ) as {
        questions?: Omit<BankQuestion, 'id' | 'teacherId' | 'createdAt'>[];
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || `تعذر تفريغ الملف بالذكاء الاصطناعي (${res.status}).`);
      }

      const list = Array.isArray(data.questions) ? data.questions : [];
      if (list.length === 0) {
        setError('لم يتم العثور على أسئلة واضحة في الملف. جرّب ملفاً أوضح أو إضافة تعليمات.');
        return;
      }

      setResults(
        list.map((q) => ({
          selected: true,
          questionText: q.questionText,
          questionType: q.questionType,
          options: q.options,
          correctAnswer: q.correctAnswer,
          points: q.points || defaultPoints,
          subject: q.subject || subject || 'عام',
        }))
      );
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('انتهت مهلة معالجة الملف. جرّب تقليل عدد الصفحات أو رفع صورة أوضح.');
      } else if (err instanceof TypeError) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setError('يبدو أنك غير متصل بالإنترنت. تحقق من الشبكة ثم أعد المحاولة.');
        } else {
          setError(describeNetworkApiError('خادم تفريغ الأسئلة'));
        }
      } else {
        setError(err instanceof Error ? err.message : 'حدث خطأ أثناء معالجة الملف.');
      }
    } finally {
      clearTimeout(timeoutId);
      setExtracting(false);
    }
  }

  async function handleImportSelected() {
    const selectedItems = results.filter((q) => q.selected && q.questionText.trim().length > 0);
    if (selectedItems.length === 0) {
      setError('يرجى تحديد سؤال واحد على الأقل للاستيراد.');
      return;
    }

    setImporting(true);
    setError('');
    try {
      await bulkImportBankQuestions(
        selectedItems.map((q) => ({
          teacherId,
          questionText: q.questionText.trim(),
          questionType: q.questionType,
          options: q.options,
          correctAnswer: q.correctAnswer,
          points: Math.max(0.5, Number(q.points) || 1),
          subject: q.subject.trim() || 'عام',
        }))
      );
      await onImported();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ الأسئلة في بنك الأسئلة.');
    } finally {
      setImporting(false);
    }
  }

  function updateItem(idx: number, patch: Partial<ExtractedQuestion>) {
    setResults((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  }

  function removeItem(idx: number) {
    setResults((prev) => prev.filter((_, i) => i !== idx));
  }

  const selectedCount = results.filter((r) => r.selected).length;

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[110] flex items-center justify-center p-4">
      <div className="glass-panel bg-white/95 dark:bg-[#15181F]/95 w-full max-w-4xl rounded-3xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="p-5 sm:p-6 border-b border-black/[0.06] dark:border-white/[0.10] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#E85D3F]/15 border border-[#E85D3F]/25 flex items-center justify-center text-[#E85D3F] shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
                تفريغ الأسئلة بالذكاء الاصطناعي
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                ارفع مذكرة PDF أو صور أو Word (.docx) أو Excel/CSV أو ملف نصي لاستخراج الأسئلة تلقائياً
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto space-y-6 flex-1">
          {error && (
            <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-4 rounded-2xl flex items-start gap-2.5 text-sm font-semibold">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {results.length === 0 ? (
            <form onSubmit={handleExtract} className="space-y-5">
              <label className="glass-surface border-2 border-dashed border-[#E85D3F]/35 hover:border-[#E85D3F]/70 rounded-3xl p-8 flex flex-col items-center justify-center text-center gap-3 cursor-pointer transition-colors">
                <UploadCloud className="w-10 h-10 text-[#E85D3F]" />
                {file ? (
                  <div className="space-y-1">
                    <p className="font-bold text-slate-900 dark:text-white flex items-center justify-center gap-2">
                      <FileText className="w-4 h-4 text-[#E85D3F]" />
                      <span>{file.name}</span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {(file.size / 1024 / 1024).toFixed(2)} MB — اضغط لتغيير الملف
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <p className="font-bold text-slate-900 dark:text-white">
                      اختر ملف المذكرة أو اسحبه هنا
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      الصيغ المدعومة: PDF (يفضل أقل من 2.8 MB) · صور (تُضغط تلقائياً) · Word (.docx) · Excel (.xlsx/.xls/.csv) · TXT / MD
                    </p>
                  </div>
                )}
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.heif,.docx,.xlsx,.xls,.csv,.txt,.md,.html,.rtf"
                  className="hidden"
                  onChange={handleFileChange}
                />
              </label>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  أو الصق نص المذكرة / الأسئلة مباشرة (اختياري)
                </label>
                <textarea
                  rows={4}
                  value={textContent}
                  onChange={(e) => setTextContent(e.target.value)}
                  placeholder="الصق هنا جزءاً من المذكرة أو الأسئلة المكتوبة ليقوم الذكاء الاصطناعي بتحويلها..."
                  className="glass-input px-4 py-3 rounded-2xl text-sm"
                />
              </div>

              <div className="grid sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    اسم المادة (المجلد)
                  </label>
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="مثال: العلوم"
                    className="glass-input px-3 py-2.5 rounded-xl text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    الدرجة الافتراضية للسؤال
                  </label>
                  <input
                    type="number"
                    min={0.5}
                    max={100}
                    step={0.5}
                    value={defaultPoints}
                    onChange={(e) => setDefaultPoints(Math.max(0.5, Number(e.target.value) || 1))}
                    className="glass-input px-3 py-2.5 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    الحد الأقصى للأسئلة
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={maxQuestions}
                    onChange={(e) =>
                      setMaxQuestions(Math.min(60, Math.max(1, Number(e.target.value) || 20)))
                    }
                    className="glass-input px-3 py-2.5 rounded-xl text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  تعليمات إضافية للذكاء الاصطناعي (اختياري)
                </label>
                <input
                  type="text"
                  value={extraInstructions}
                  onChange={(e) => setExtraInstructions(e.target.value)}
                  placeholder="مثال: ركز على أسئلة الاختيار من متعدد فقط، أو استخرج من الصفحة الأولى فقط"
                  className="glass-input px-4 py-2.5 rounded-xl text-sm"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-3 rounded-xl glass-surface text-xs font-bold text-slate-600 dark:text-slate-300"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={extracting || (!file && !textContent.trim())}
                  className="px-7 py-3 rounded-xl bg-[#E85D3F] hover:bg-[#E85D3F] text-white text-sm font-bold flex items-center gap-2 transition-colors disabled:opacity-50"
                >
                  {extracting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>جاري التفريغ وتحليل الملف...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>تفريغ الأسئلة الآن</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 glass-surface rounded-2xl p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <CheckCircle2 className="w-5 h-5 text-[#E85D3F]" />
                  <span>
                    تم استخراج {results.length} سؤال — محدد للحفظ: {selectedCount}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const allSelected = results.every((r) => r.selected);
                      setResults((prev) => prev.map((r) => ({ ...r, selected: !allSelected })));
                    }}
                    className="text-xs font-bold text-[#D44C2F] dark:text-[#FF7A5C] hover:underline px-2"
                  >
                    {results.every((r) => r.selected) ? 'إلغاء تحديد الكل' : 'تحديد الكل'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setResults([])}
                    className="text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white px-2"
                  >
                    تفريغ ملف آخر
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {results.map((q, idx) => (
                  <div
                    key={idx}
                    className={`glass-surface rounded-2xl p-4 space-y-3 border ${
                      q.selected ? 'border-[#E85D3F]/40' : 'border-transparent opacity-60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <label className="flex items-start gap-3 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={q.selected}
                          onChange={(e) => updateItem(idx, { selected: e.target.checked })}
                          className="w-4 h-4 mt-1 accent-[#E85D3F]"
                        />
                        <div className="flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            <span className="text-[#D44C2F] dark:text-[#FF7A5C]">{typeLabel(q.questionType)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{q.subject}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">الدرجة: {q.points}</span>
                          </div>
                          <textarea
                            rows={2}
                            value={q.questionText}
                            onChange={(e) => updateItem(idx, { questionText: e.target.value })}
                            className="glass-input px-3 py-2 rounded-xl text-sm font-bold"
                          />
                        </div>
                      </label>
                      <button
                        type="button"
                        onClick={() => removeItem(idx)}
                        className="p-2 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-500/10"
                        title="حذف السؤال"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {Array.isArray(q.options) && q.options.length > 0 && q.questionType !== 'matching' && (
                      <div className="pr-7 grid sm:grid-cols-2 gap-2 text-xs">
                        {q.options.map((opt, optIdx) => {
                          const isCorrect = opt === q.correctAnswer;
                          return (
                            <div
                              key={optIdx}
                              className={`px-3 py-2 rounded-xl border ${
                                isCorrect
                                  ? 'bg-[#E85D3F]/10 dark:bg-[#B8F25A]/10 border-[#E85D3F]/40 text-[#141416] dark:text-[#B8F25A] font-bold'
                                  : 'bg-[#ECEAE3]/60 dark:bg-white/[0.04] border-transparent text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {isCorrect ? '✓ ' : ''}
                              {opt}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {q.questionType === 'matching' &&
                      !Array.isArray(q.options) &&
                      Array.isArray((q.options as { pairs?: MatchingPair[] })?.pairs) && (
                        <div className="pr-7 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                          {((q.options as { pairs: MatchingPair[] }).pairs || []).map((p, pIdx) => (
                            <div key={pIdx} className="px-3 py-1.5 rounded-lg bg-[#ECEAE3]/60 dark:bg-white/[0.04]">
                              {p.left} ← {p.right}
                            </div>
                          ))}
                        </div>
                      )}

                    {q.questionType === 'short_answer' && q.correctAnswer && (
                      <p className="pr-7 text-xs text-[#5B5B63] dark:text-[#B8F25A] font-semibold">
                        الإجابة النموذجية: {q.correctAnswer}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {results.length > 0 && (
          <div className="p-4 sm:p-5 border-t border-black/[0.06] dark:border-white/[0.10] flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl glass-surface text-xs font-bold text-slate-600 dark:text-slate-300"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={importing || selectedCount === 0}
              onClick={handleImportSelected}
              className="px-7 py-2.5 rounded-xl bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] hover:bg-[#26262B] dark:hover:bg-[#a6e047] text-sm font-bold flex items-center gap-2 transition-colors disabled:opacity-50"
            >
              {importing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري الحفظ...</span>
                </>
              ) : (
                <span>حفظ {selectedCount} سؤال في بنك الأسئلة</span>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
