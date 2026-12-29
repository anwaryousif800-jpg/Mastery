import React, { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { Quiz, Submission } from '../types';
import { Plus, SlidersHorizontal, BookOpen, ShieldAlert, CheckCircle2, Clock } from 'lucide-react';

export type DashboardTimeframe = 'all' | '24h' | '7d' | '30d';
export type DashboardStatusFilter = 'all' | 'completed' | 'disqualified' | 'in_progress';

interface TeacherDashboardBentoProps {
  teacherName: string;
  quizzes: Quiz[];
  submissions: Submission[];
  filteredSubmissions: Submission[];
  studentsCount: number;
  timeframe: DashboardTimeframe;
  onTimeframeChange: (value: DashboardTimeframe) => void;
  subjectFilter: string;
  onSubjectFilterChange: (value: string) => void;
  statusFilter: DashboardStatusFilter;
  onStatusFilterChange: (value: DashboardStatusFilter) => void;
  subjects: string[];
}

export function TeacherDashboardBento({
  teacherName,
  quizzes,
  submissions,
  filteredSubmissions,
  studentsCount,
  timeframe,
  onTimeframeChange,
  subjectFilter,
  onSubjectFilterChange,
  statusFilter,
  onStatusFilterChange,
  subjects,
}: TeacherDashboardBentoProps) {
  const navigate = useNavigate();
  const nowMs = Date.now();

  const metrics = useMemo(() => {
    const total = filteredSubmissions.length;
    const completed = filteredSubmissions.filter((s) => s.status === 'completed');
    const disqualified = filteredSubmissions.filter((s) => s.status === 'disqualified');
    const inProgress = filteredSubmissions.filter((s) => s.status === 'in_progress');

    const avgScorePct =
      completed.length > 0
        ? Math.round(
            completed.reduce((acc, s) => {
              const denom = s.totalPoints > 0 ? s.totalPoints : 1;
              return acc + Math.min(100, Math.max(0, (s.score / denom) * 100));
            }, 0) / completed.length
          )
        : 0;

    const flaggedRatePct =
      total > 0
        ? Math.round(((disqualified.length + filteredSubmissions.filter((s) => (s.warningsCount || 0) > 0 && s.status !== 'disqualified').length) / total) * 100)
        : 0;

    const completionRatePct = total > 0 ? Math.round((completed.length / total) * 100) : 0;

    // Build chronological dual sparkline points from real submissions (last 10)
    const chrono = [...filteredSubmissions]
      .sort((a, b) => (a.completedAt || a.startedAt || '').localeCompare(b.completedAt || b.startedAt || ''))
      .slice(-10);

    const scoreSeries = chrono.map((s) => {
      const denom = s.totalPoints > 0 ? s.totalPoints : 1;
      return Math.round(Math.min(100, Math.max(0, (s.score / denom) * 100)));
    });
    const warnSeries = chrono.map((s) => {
      if (s.status === 'disqualified') return 92;
      return Math.min(100, (s.warningsCount || 0) * 28);
    });

    // Dot-matrix (7 rows x 12 cols = 84 dots) representing real completed / flagged / active proportions
    const totalDots = 84;
    const completedDots = total > 0 ? Math.round((completed.length / total) * totalDots) : 0;
    const flaggedDots = total > 0 ? Math.round((disqualified.length / total) * totalDots) : 0;
    const progressDots = total > 0 ? Math.min(totalDots - completedDots - flaggedDots, Math.round((inProgress.length / total) * totalDots)) : 0;

    return {
      total,
      completedCount: completed.length,
      disqualifiedCount: disqualified.length,
      inProgressCount: inProgress.length,
      avgScorePct,
      flaggedRatePct,
      completionRatePct,
      scoreSeries,
      warnSeries,
      totalDots,
      completedDots,
      flaggedDots,
      progressDots,
    };
  }, [filteredSubmissions]);

  // Quiz breakdown for the vertical capsule pill-bar chart (matching bottom-left card of reference)
  const quizColumns = useMemo(() => {
    const filteredQuizzes = quizzes.filter((q) =>
      subjectFilter === 'all' ? true : (q.subject || 'عام') === subjectFilter
    );

    const byQuiz = new Map<
      string,
      { id: string; title: string; completed: number; flagged: number; total: number; isLive: boolean; startMs: number }
    >();

    for (const q of filteredQuizzes) {
      const startMs = new Date(q.startTime).getTime();
      const endMs = new Date(q.endTime).getTime();
      const valid = !Number.isNaN(startMs) && !Number.isNaN(endMs);
      const isLive = !valid || (nowMs >= startMs && nowMs <= endMs);
      byQuiz.set(q.id, {
        id: q.id,
        title: q.title,
        completed: 0,
        flagged: 0,
        total: 0,
        isLive,
        startMs: Number.isNaN(startMs) ? 0 : startMs,
      });
    }

    for (const sub of filteredSubmissions) {
      const entry = byQuiz.get(sub.quizId) || {
        id: sub.quizId,
        title: sub.quizTitle || 'اختبار',
        completed: 0,
        flagged: 0,
        total: 0,
        isLive: false,
        startMs: new Date(sub.startedAt || 0).getTime() || 0,
      };
      entry.total += 1;
      if (sub.status === 'completed') entry.completed += 1;
      else entry.flagged += 1;
      byQuiz.set(sub.quizId, entry);
    }

    const list = Array.from(byQuiz.values())
      .sort((a, b) => b.total - a.total || b.startMs - a.startMs)
      .slice(0, 8);

    const maxTotal = Math.max(1, ...list.map((i) => Math.max(i.completed, i.flagged, i.total)));
    return { list, maxTotal };
  }, [quizzes, filteredSubmissions, subjectFilter, nowMs]);

  // Horizontal timeline bars (matching right panel of reference)
  const timelineRows = useMemo(() => {
    const filteredQuizzes = quizzes
      .filter((q) => (subjectFilter === 'all' ? true : (q.subject || 'عام') === subjectFilter))
      .sort((a, b) => {
        const at = new Date(a.startTime).getTime() || 0;
        const bt = new Date(b.startTime).getTime() || 0;
        return bt - at;
      })
      .slice(0, 8);

    const maxDuration = Math.max(30, ...filteredQuizzes.map((q) => Math.max(5, q.durationMinutes || 30)));

    return filteredQuizzes.map((q, idx) => {
      const quizSubs = submissions.filter((s) => s.quizId === q.id);
      const flagged = quizSubs.filter((s) => s.status === 'disqualified').length;
      const startDate = new Date(q.startTime);
      const endDate = new Date(q.endTime);
      const valid = !Number.isNaN(startDate.getTime()) && !Number.isNaN(endDate.getTime());
      const isLive = !valid || (nowMs >= startDate.getTime() && nowMs <= endDate.getTime());
      const isUpcoming = valid && nowMs < startDate.getTime();

      const tone: 'lime' | 'orange' | 'white' =
        flagged > 0 || isUpcoming ? 'orange' : isLive ? 'lime' : 'white';

      const widthPct = Math.max(34, Math.min(82, Math.round((Math.max(10, q.durationMinutes || 20) / maxDuration) * 72) + 12));
      const offsetPct = Math.min(100 - widthPct, (idx * 11) % 36);
      const dateLabel = valid ? format(startDate, 'dd.MM') : '--.--';

      return {
        id: q.id,
        title: q.title,
        dateLabel,
        tone,
        widthPct,
        offsetPct,
        subsCount: quizSubs.length,
        flaggedCount: flagged,
        duration: q.durationMinutes,
      };
    });
  }, [quizzes, submissions, subjectFilter, nowMs]);

  const sparkPath = (values: number[], width: number, height: number): string => {
    if (values.length === 0) return '';
    if (values.length === 1) {
      const y = height - (values[0] / 100) * (height - 10) - 5;
      return `M 0 ${y} L ${width} ${y}`;
    }
    const step = width / (values.length - 1);
    return values
      .map((v, i) => {
        const x = i * step;
        const y = height - (v / 100) * (height - 12) - 6;
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  };

  return (
    <section
      aria-label="ملخص لوحة التحكم"
      className="rounded-[28px] bg-[#0B0C0E] border border-white/[0.08] p-4 sm:p-6 text-white shadow-[0_24px_60px_rgba(0,0,0,0.38)] space-y-5 overflow-hidden"
    >
      {/* Top Header + Interactive Filter Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl sm:text-[28px] font-extrabold tracking-tight text-white">
              لوحة التحكم
            </h1>
            <span className="text-xs font-semibold text-[#9BA3B2] tabular-nums hidden sm:inline">
              {teacherName}
            </span>
          </div>
          <p className="text-xs text-[#9BA3B2] tabular-nums">
            {quizzes.length} اختبار · {metrics.total} محاولة معروضة · {studentsCount} طالب
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#16181D] border border-white/[0.08] text-xs font-bold text-[#D7DCE5]">
            <span className="text-[#8B93A4]">المدة:</span>
            <select
              aria-label="تصفية حسب المدة"
              value={timeframe}
              onChange={(e) => onTimeframeChange(e.target.value as DashboardTimeframe)}
              className="bg-transparent text-white outline-none cursor-pointer font-bold"
            >
              <option value="all" className="bg-[#16181D] text-white">الكل</option>
              <option value="24h" className="bg-[#16181D] text-white">24 ساعة</option>
              <option value="7d" className="bg-[#16181D] text-white">7 أيام</option>
              <option value="30d" className="bg-[#16181D] text-white">30 يوماً</option>
            </select>
          </div>

          {subjects.length > 0 && (
            <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#16181D] border border-white/[0.08] text-xs font-bold text-[#D7DCE5]">
              <span className="text-[#8B93A4]">المادة:</span>
              <select
                aria-label="تصفية حسب المادة"
                value={subjectFilter}
                onChange={(e) => onSubjectFilterChange(e.target.value)}
                className="bg-transparent text-white outline-none cursor-pointer font-bold max-w-[120px]"
              >
                <option value="all" className="bg-[#16181D] text-white">كل المواد</option>
                {subjects.map((sub) => (
                  <option key={sub} value={sub} className="bg-[#16181D] text-white">
                    {sub}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#16181D] border border-white/[0.08] text-xs font-bold text-[#D7DCE5]">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#8B93A4]" />
            <select
              aria-label="تصفية حسب الحالة"
              value={statusFilter}
              onChange={(e) => onStatusFilterChange(e.target.value as DashboardStatusFilter)}
              className="bg-transparent text-white outline-none cursor-pointer font-bold"
            >
              <option value="all" className="bg-[#16181D] text-white">كل الحالات</option>
              <option value="completed" className="bg-[#16181D] text-white">المكتملة</option>
              <option value="disqualified" className="bg-[#16181D] text-white">المستبعدة</option>
              <option value="in_progress" className="bg-[#16181D] text-white">قيد الحل</option>
            </select>
          </div>

          <Link
            to="/teacher/quizzes/new"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#B8F25A] hover:bg-[#c5f872] text-[#0B0C0E] text-xs font-extrabold transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>اختبار جديد</span>
          </Link>
        </div>
      </div>

      {/* Main Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Right/Start Cluster in RTL (7 cols): 2 KPI cards + Wide Pill-Bar Card */}
        <div className="lg:col-span-7 flex flex-col gap-4 min-w-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Card 1: Performance & Flags Sparkline */}
            <div className="rounded-[24px] bg-[#16181D] border border-white/[0.06] p-5 flex flex-col justify-between gap-4 min-h-[210px] hover:border-white/[0.14] transition-colors">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-extrabold tracking-wide text-[#D7DCE5]">
                  الأداء والتحذيرات
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-[#8B93A4]">
                  {metrics.total} سجل
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="block w-0 h-0 border-x-[5px] border-x-transparent border-b-[7px] border-b-[#B8F25A]" />
                  <p className="text-3xl font-extrabold font-mono tabular-nums text-white leading-none">
                    {metrics.avgScorePct}%
                  </p>
                  <p className="text-[11px] font-semibold text-[#9BA3B2]">متوسط الدرجات</p>
                </div>
                <div className="space-y-1">
                  <span className="block w-0 h-0 border-x-[5px] border-x-transparent border-t-[7px] border-t-[#FF8A2B]" />
                  <p className="text-3xl font-extrabold font-mono tabular-nums text-white leading-none">
                    {metrics.flaggedRatePct}%
                  </p>
                  <p className="text-[11px] font-semibold text-[#9BA3B2]">نسبة التحذيرات</p>
                </div>
              </div>

              <div className="w-full h-16 mt-auto">
                {metrics.scoreSeries.length > 0 ? (
                  <svg
                    viewBox="0 0 260 64"
                    className="w-full h-full overflow-visible"
                    preserveAspectRatio="none"
                    aria-label="رسم بياني لمعدل الدرجات والتحذيرات"
                  >
                    <line x1="0" y1="32" x2="260" y2="32" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 4" />
                    <path
                      d={sparkPath(metrics.scoreSeries, 260, 64)}
                      fill="none"
                      stroke="#B8F25A"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d={sparkPath(metrics.warnSeries, 260, 64)}
                      fill="none"
                      stroke="#FF8A2B"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : (
                  <div className="h-full flex items-center justify-center rounded-xl bg-white/[0.02] border border-dashed border-white/[0.08] text-[11px] text-[#8B93A4]">
                    بانتظار تسليمات الطلاب
                  </div>
                )}
              </div>
            </div>

            {/* Card 2: Status Distribution Dot-Matrix */}
            <div className="rounded-[24px] bg-[#16181D] border border-white/[0.06] p-5 flex flex-col justify-between gap-4 min-h-[210px] hover:border-white/[0.14] transition-colors">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-extrabold tracking-wide text-[#D7DCE5]">
                  توزيع الحالات
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-[#8B93A4]">
                  {metrics.completedCount}/{metrics.total || 0}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="block w-0 h-0 border-x-[5px] border-x-transparent border-b-[7px] border-b-[#B8F25A]" />
                  <p className="text-3xl font-extrabold font-mono tabular-nums text-white leading-none">
                    {metrics.completionRatePct}%
                  </p>
                  <p className="text-[11px] font-semibold text-[#9BA3B2]">نسبة الإكمال</p>
                </div>
                <div className="space-y-1">
                  <span className="block w-0 h-0 border-x-[5px] border-x-transparent border-t-[7px] border-t-[#FF8A2B]" />
                  <p className="text-3xl font-extrabold font-mono tabular-nums text-white leading-none">
                    {studentsCount}
                  </p>
                  <p className="text-[11px] font-semibold text-[#9BA3B2]">طالب مسجل</p>
                </div>
              </div>

              {/* 12x7 Dot Matrix built strictly from real submission ratios */}
              <div
                className="grid grid-cols-12 gap-[6px] pt-1"
                aria-label="مصفوفة توزيع حالات الاختبار"
              >
                {Array.from({ length: metrics.totalDots }).map((_, idx) => {
                  const isCompleted = idx < metrics.completedDots;
                  const isFlagged =
                    !isCompleted && idx < metrics.completedDots + metrics.flaggedDots;
                  const isProgress =
                    !isCompleted &&
                    !isFlagged &&
                    idx < metrics.completedDots + metrics.flaggedDots + metrics.progressDots;
                  const bg = isCompleted
                    ? 'bg-[#B8F25A]'
                    : isFlagged
                      ? 'bg-[#FF8A2B]'
                      : isProgress
                        ? 'bg-white'
                        : 'bg-white/[0.12]';
                  return (
                    <span
                      key={idx}
                      className={`w-[5px] h-[5px] rounded-full mx-auto transition-colors ${bg}`}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {/* Card 3: Quiz Analysis Vertical Capsule Pill-Bar Chart */}
          <div className="rounded-[24px] bg-[#16181D] border border-white/[0.06] p-5 flex flex-col justify-between gap-5 flex-1 min-h-[255px] hover:border-white/[0.14] transition-colors">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-extrabold tracking-wide text-[#D7DCE5]">
                تحليل الاختبارات
              </h2>
              <span className="text-[11px] text-[#8B93A4]">اضغط على أي اختبار للتعديل</span>
            </div>

            {quizColumns.list.length === 0 ? (
              <div className="flex-1 min-h-[140px] flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] text-center p-4">
                <BookOpen className="w-6 h-6 text-[#8B93A4]" />
                <p className="text-xs font-bold text-[#9BA3B2]">لا توجد اختبارات مطابقة للفلاتر الحالية</p>
              </div>
            ) : (
              <div className="flex items-end justify-around gap-2 sm:gap-3 pt-2 pb-1 min-h-[155px] overflow-x-auto no-scrollbar">
                {quizColumns.list.map((col, idx) => {
                  const limeH = Math.max(28, Math.round((col.completed / quizColumns.maxTotal) * 58) + 22);
                  const orangeH = Math.max(26, Math.round((col.flagged / quizColumns.maxTotal) * 50) + 20);
                  const whiteH = Math.max(26, Math.round((col.total / quizColumns.maxTotal) * 44) + 18);
                  const flip = idx % 2 === 1;

                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => navigate(`/teacher/quizzes/edit/${col.id}`)}
                      title={col.title}
                      className="group relative flex flex-col items-center gap-1.5 min-w-[38px] flex-1 max-w-[62px] py-1 focus:outline-none"
                    >
                      <span
                        className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-white/[0.08] pointer-events-none"
                        aria-hidden="true"
                      />
                      <div className="relative z-10 flex flex-col items-center gap-1.5">
                        {flip ? (
                          <>
                            <span
                              style={{ height: `${limeH}px` }}
                              className="w-9 rounded-full bg-[#B8F25A] text-[#0B0C0E] font-mono tabular-nums text-[11px] font-extrabold flex items-center justify-center group-hover:scale-105 transition-transform"
                            >
                              {col.completed}
                            </span>
                            <span className="w-2 h-2 rounded-full bg-white" />
                            <span
                              style={{ height: `${orangeH}px` }}
                              className="w-9 rounded-full bg-[#FF8A2B] text-[#0B0C0E] font-mono tabular-nums text-[11px] font-extrabold flex items-center justify-center group-hover:scale-105 transition-transform"
                            >
                              {col.flagged}
                            </span>
                          </>
                        ) : (
                          <>
                            <span
                              style={{ height: `${whiteH}px` }}
                              className="w-9 rounded-full bg-white text-[#0B0C0E] font-mono tabular-nums text-[11px] font-extrabold flex items-center justify-center group-hover:scale-105 transition-transform"
                            >
                              {col.total}
                            </span>
                            <span className="w-2 h-2 rounded-full bg-[#B8F25A]" />
                            <span
                              style={{ height: `${limeH}px` }}
                              className="w-9 rounded-full bg-[#B8F25A] text-[#0B0C0E] font-mono tabular-nums text-[11px] font-extrabold flex items-center justify-center group-hover:scale-105 transition-transform"
                            >
                              {col.completed}
                            </span>
                          </>
                        )}
                      </div>
                      <span className="relative z-10 text-[10px] font-bold text-[#9BA3B2] truncate max-w-[56px] group-hover:text-white transition-colors">
                        {col.title}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.06] text-[11px] font-bold text-[#D7DCE5]">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-white ring-2 ring-white/25" />
                  الإجمالي
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#B8F25A] ring-2 ring-[#B8F25A]/25" />
                  مكتمل ({metrics.completedCount})
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#FF8A2B] ring-2 ring-[#FF8A2B]/25" />
                  استبعاد/قيد الحل ({metrics.disqualifiedCount + metrics.inProgressCount})
                </span>
              </div>
              <span className="font-mono tabular-nums text-white">
                الإجمالي: <span className="text-[#B8F25A]">{metrics.total}</span>
              </span>
            </div>
          </div>
        </div>

        {/* Left/End Cluster in RTL (5 cols): Horizontal Quizzes Timeline */}
        <div className="lg:col-span-5 rounded-[24px] bg-[#16181D] border border-white/[0.06] p-5 flex flex-col justify-between gap-5 min-w-0 hover:border-white/[0.14] transition-colors">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-extrabold tracking-wide text-[#D7DCE5]">
              الجدول الزمني للاختبارات
            </h2>
            <Link
              to="/teacher/quizzes"
              className="text-[11px] font-bold text-[#B8F25A] hover:underline"
            >
              إدارة الكل
            </Link>
          </div>

          {timelineRows.length === 0 ? (
            <div className="flex-1 min-h-[260px] flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] p-6 text-center">
              <Clock className="w-7 h-7 text-[#8B93A4]" />
              <p className="text-xs font-bold text-[#9BA3B2]">
                لم يتم إنشاء أي اختبارات بعد. ابدأ بإنشاء أول اختبار الآن!
              </p>
              <Link
                to="/teacher/quizzes/new"
                className="px-4 py-2 rounded-full bg-[#B8F25A] text-[#0B0C0E] text-xs font-extrabold"
              >
                إنشاء اختبار
              </Link>
            </div>
          ) : (
            <div className="relative flex-1 flex flex-col justify-between gap-3 py-1">
              {/* Vertical dashed grid lines */}
              <div
                className="absolute inset-y-0 left-0 right-14 grid grid-cols-5 pointer-events-none"
                aria-hidden="true"
              >
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="border-r border-dashed border-white/[0.07] first:border-r-0" />
                ))}
              </div>

              <div className="relative z-10 space-y-3">
                {timelineRows.map((row) => {
                  const barClass =
                    row.tone === 'lime'
                      ? 'bg-[#B8F25A] text-[#0B0C0E]'
                      : row.tone === 'orange'
                        ? 'bg-[#FF8A2B] text-[#0B0C0E]'
                        : 'bg-white text-[#0B0C0E]';
                  const Icon =
                    row.tone === 'lime'
                      ? CheckCircle2
                      : row.tone === 'orange'
                        ? ShieldAlert
                        : Clock;

                  return (
                    <div key={row.id} className="flex items-center gap-3">
                      <span className="w-11 text-[11px] font-mono tabular-nums font-bold text-[#9BA3B2] shrink-0 text-right">
                        {row.dateLabel}
                      </span>
                      <div className="relative flex-1 h-10 flex items-center min-w-0">
                        <button
                          type="button"
                          onClick={() => navigate(`/teacher/quizzes/edit/${row.id}`)}
                          style={{
                            width: `${row.widthPct}%`,
                            marginRight: `${row.offsetPct}%`,
                          }}
                          className={`h-9 rounded-full px-2 flex items-center justify-between gap-2 text-right font-extrabold text-[11px] shadow-sm hover:brightness-105 active:scale-[0.99] transition-all min-w-[115px] ${barClass}`}
                          title={`${row.title} — ${row.duration} دقيقة · ${row.subsCount} تسليم`}
                        >
                          <span className="w-6 h-6 rounded-full bg-[#0B0C0E] text-white flex items-center justify-center shrink-0">
                            <Icon className="w-3.5 h-3.5" />
                          </span>
                          <span className="truncate flex-1">{row.title}</span>
                          <span className="font-mono tabular-nums text-[10px] font-extrabold px-1.5 shrink-0">
                            {row.subsCount}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Scale Ticks */}
              <div className="relative z-10 flex items-center gap-3 pt-1">
                <span className="w-11 shrink-0" />
                <div className="flex-1 flex items-center justify-between text-[10px] font-mono tabular-nums text-[#8B93A4]">
                  <span>0</span>
                  <span>25%</span>
                  <span>50%</span>
                  <span>75%</span>
                  <span>100%</span>
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.06] text-[11px] font-bold text-[#D7DCE5]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#B8F25A]" />
                متاح
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#FF8A2B]" />
                تنبيه / قريباً
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-white" />
                منتهي
              </span>
            </div>
            <span className="font-mono tabular-nums text-white">
              الإجمالي: <span className="text-[#B8F25A]">{timelineRows.length}</span>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
