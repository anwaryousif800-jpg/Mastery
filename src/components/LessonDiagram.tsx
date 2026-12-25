import React from 'react';
import {
  Lightbulb,
  Briefcase,
  FlaskConical,
  Cog,
  Compass,
  BarChart3,
  ShieldCheck,
  Layers,
  HeartPulse,
  Rocket,
  Scale,
  Cpu,
  ArrowLeft,
  RotateCw,
  Plus,
  Equal,
} from 'lucide-react';
import { LessonDiagramItem, LessonSlide, LessonVisualIcon } from '../types';

export function SlideThemeIcon({
  icon,
  className = 'w-5 h-5',
}: {
  icon?: LessonVisualIcon;
  className?: string;
}) {
  switch (icon) {
    case 'briefcase':
      return <Briefcase className={className} />;
    case 'flask':
      return <FlaskConical className={className} />;
    case 'gear':
      return <Cog className={className} />;
    case 'compass':
      return <Compass className={className} />;
    case 'chart':
      return <BarChart3 className={className} />;
    case 'shield':
      return <ShieldCheck className={className} />;
    case 'layers':
      return <Layers className={className} />;
    case 'heart':
      return <HeartPulse className={className} />;
    case 'rocket':
      return <Rocket className={className} />;
    case 'scale':
      return <Scale className={className} />;
    case 'cpu':
      return <Cpu className={className} />;
    default:
      return <Lightbulb className={className} />;
  }
}

export function hasSlideDiagram(slide: LessonSlide): boolean {
  return (
    Boolean(slide.diagramType) &&
    slide.diagramType !== 'none' &&
    Array.isArray(slide.diagramItems) &&
    slide.diagramItems.length >= 2
  );
}

interface LessonDiagramProps {
  slide: LessonSlide;
  accentHex: string;
  progress: number;
  playing: boolean;
}

export function LessonDiagram({ slide, accentHex, progress, playing }: LessonDiagramProps) {
  if (!hasSlideDiagram(slide)) return null;
  const items = (slide.diagramItems || []).slice(0, 5);
  const type = slide.diagramType!;
  const isVisible = (idx: number, total: number) => {
    if (!playing) return true;
    const threshold = 0.06 + (idx * 0.55) / Math.max(1, total);
    return progress >= threshold;
  };

  return (
    <div
      dir="rtl"
      className="rounded-2xl border border-white/15 bg-black/30 backdrop-blur-md p-4 sm:p-5 flex flex-col gap-3 shadow-inner"
    >
      {/* Diagram header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
            style={{ backgroundColor: `${accentHex}29`, color: accentHex }}
          >
            <SlideThemeIcon icon={slide.visualIcon} className="w-4 h-4" />
          </span>
          <p className="text-xs sm:text-sm font-extrabold text-white truncate">
            {slide.diagramTitle || 'رسم توضيحي'}
          </p>
        </div>
        <span
          className="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0"
          style={{ backgroundColor: `${accentHex}24`, color: accentHex }}
        >
          {DIAGRAM_TYPE_SHORT_LABEL[type] || 'مخطط'}
        </span>
      </div>

      {/* 1. Steps Flow */}
      {type === 'steps' && (
        <div className="flex flex-col gap-2">
          {items.map((item, idx) => {
            const show = isVisible(idx, items.length);
            return (
              <div
                key={idx}
                className={`transition-all duration-500 ${
                  show ? 'opacity-100 translate-y-0' : 'opacity-20 translate-y-2'
                }`}
              >
                <div className="flex items-start gap-2.5 rounded-xl bg-white/[0.06] border border-white/10 p-2.5">
                  <span
                    className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-extrabold text-slate-950 shrink-0 mt-0.5"
                    style={{ backgroundColor: accentHex }}
                  >
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-extrabold text-white">{item.label}</p>
                    {item.detail && (
                      <p className="text-[11px] text-slate-300 leading-snug mt-0.5">
                        {item.detail}
                      </p>
                    )}
                  </div>
                </div>
                {idx < items.length - 1 && (
                  <div className="flex justify-center py-0.5">
                    <svg width="16" height="12" viewBox="0 0 16 12" fill="none">
                      <path
                        d="M8 0V9M8 9L4 5M8 9L12 5"
                        stroke={accentHex}
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 2. Cycle Diagram (SVG ring + Arabic nodes) */}
      {type === 'cycle' && (
        <div className="relative flex flex-col items-center gap-3 py-1">
          <div className="relative w-full max-w-[260px] aspect-square mx-auto">
            <svg viewBox="0 0 240 240" className="w-full h-full">
              <circle
                cx="120"
                cy="120"
                r="76"
                fill="none"
                stroke={accentHex}
                strokeWidth="3"
                strokeOpacity="0.35"
                strokeDasharray="8 6"
              />
              <circle
                cx="120"
                cy="120"
                r="76"
                fill="none"
                stroke={accentHex}
                strokeWidth="3.5"
                strokeDasharray={`${Math.min(1, playing ? progress * 1.4 : 1) * 478} 478`}
                strokeLinecap="round"
                transform="rotate(-90 120 120)"
              />
              <circle cx="120" cy="120" r="30" fill={`${accentHex}22`} stroke={accentHex} strokeWidth="1.5" />
            </svg>
            <div className="absolute inset-0 flex items-center justify-center">
              <RotateCw
                className={`w-6 h-6 ${playing ? 'animate-spin' : ''}`}
                style={{ color: accentHex, animationDuration: '9s' }}
              />
            </div>
            {items.map((item, idx) => {
              const angle = (idx / items.length) * Math.PI * 2 - Math.PI / 2;
              const rx = 50 + Math.cos(angle) * 38;
              const ry = 50 + Math.sin(angle) * 38;
              const show = isVisible(idx, items.length);
              return (
                <div
                  key={idx}
                  style={{ left: `${rx}%`, top: `${ry}%` }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 w-[92px] text-center rounded-xl bg-slate-950/90 border border-white/20 px-2 py-1.5 shadow-lg transition-all duration-500 ${
                    show ? 'opacity-100 scale-100' : 'opacity-20 scale-90'
                  }`}
                >
                  <p className="text-[10px] font-extrabold leading-tight" style={{ color: accentHex }}>
                    {idx + 1}. {item.label}
                  </p>
                </div>
              );
            })}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 w-full">
            {items.map((item, idx) => (
              <div
                key={idx}
                className={`text-[10.5px] text-slate-200 bg-white/[0.05] rounded-lg px-2.5 py-1.5 border border-white/10 transition-opacity ${
                  isVisible(idx, items.length) ? 'opacity-100' : 'opacity-25'
                }`}
              >
                <span className="font-extrabold" style={{ color: accentHex }}>
                  {idx + 1}. {item.label}:
                </span>{' '}
                {item.detail || ''}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. Side-by-side Compare */}
      {type === 'compare' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {items.map((item, idx) => {
            const show = isVisible(idx, items.length);
            const highlight = idx % 2 === 0 ? accentHex : '#38bdf8';
            return (
              <div
                key={idx}
                style={{ borderColor: show ? `${highlight}70` : 'rgba(255,255,255,0.12)' }}
                className={`rounded-xl bg-white/[0.06] border p-3 space-y-1.5 transition-all duration-500 ${
                  show ? 'opacity-100 scale-100' : 'opacity-20 scale-95'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: highlight }}
                  />
                  <p className="text-xs sm:text-sm font-extrabold text-white">{item.label}</p>
                </div>
                {item.detail && (
                  <p className="text-[11px] text-slate-300 leading-relaxed">{item.detail}</p>
                )}
                {typeof item.value === 'number' && (
                  <div className="pt-1">
                    <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-700"
                        style={{
                          width: `${show ? Math.max(8, Math.min(100, item.value)) : 0}%`,
                          backgroundColor: highlight,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 4. Timeline */}
      {type === 'timeline' && (
        <div className="relative pr-5 space-y-3 py-1">
          <div
            className="absolute right-[9px] top-2 bottom-2 w-0.5 rounded-full"
            style={{ backgroundColor: `${accentHex}55` }}
          />
          {items.map((item, idx) => {
            const show = isVisible(idx, items.length);
            return (
              <div
                key={idx}
                className={`relative flex flex-col gap-0.5 rounded-xl bg-white/[0.05] border border-white/10 p-2.5 transition-all duration-500 ${
                  show ? 'opacity-100 translate-x-0' : 'opacity-20 -translate-x-2'
                }`}
              >
                <span
                  className="absolute -right-[16px] top-3.5 w-3 h-3 rounded-full border-2 border-slate-950"
                  style={{ backgroundColor: accentHex }}
                />
                <p className="text-xs sm:text-sm font-extrabold text-white">{item.label}</p>
                {item.detail && (
                  <p className="text-[11px] text-slate-300 leading-snug">{item.detail}</p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 5. Hierarchy / Tree */}
      {type === 'hierarchy' && (
        <div className="flex flex-col items-center gap-2 py-1">
          <div
            className="rounded-xl px-4 py-2 text-center border font-extrabold text-xs sm:text-sm text-white shadow-md"
            style={{ backgroundColor: `${accentHex}28`, borderColor: accentHex }}
          >
            {items[0]?.label}
            {items[0]?.detail && (
              <p className="text-[10.5px] font-semibold text-slate-200 mt-0.5">{items[0].detail}</p>
            )}
          </div>
          <div className="w-0.5 h-3" style={{ backgroundColor: `${accentHex}90` }} />
          <div className="w-3/4 h-0.5 rounded-full" style={{ backgroundColor: `${accentHex}60` }} />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 w-full pt-0.5">
            {items.slice(1).map((item, idx) => {
              const show = isVisible(idx + 1, items.length);
              return (
                <div
                  key={idx}
                  className={`rounded-xl bg-white/[0.06] border border-white/15 p-2.5 text-center transition-all duration-500 ${
                    show ? 'opacity-100 translate-y-0' : 'opacity-20 translate-y-2'
                  }`}
                >
                  <p className="text-xs font-extrabold" style={{ color: accentHex }}>
                    {item.label}
                  </p>
                  {item.detail && (
                    <p className="text-[10.5px] text-slate-300 leading-snug mt-0.5">
                      {item.detail}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 6. Bar Chart */}
      {type === 'bars' && (
        <div className="space-y-2.5 py-1">
          {items.map((item, idx) => {
            const val =
              typeof item.value === 'number'
                ? Math.max(8, Math.min(100, item.value))
                : Math.max(25, 90 - idx * 18);
            const show = isVisible(idx, items.length);
            return (
              <div key={idx} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                  <span className="text-slate-100 truncate">{item.label}</span>
                  <span className="font-mono tabular-nums" style={{ color: accentHex }}>
                    {val}%
                  </span>
                </div>
                <div className="h-3.5 rounded-full bg-white/10 overflow-hidden p-0.5">
                  <div
                    className="h-full rounded-full transition-all duration-700"
                    style={{
                      width: `${show ? val : 0}%`,
                      background: `linear-gradient(270deg, ${accentHex}, ${accentHex}88)`,
                    }}
                  />
                </div>
                {item.detail && (
                  <p className="text-[10px] text-slate-300 leading-snug">{item.detail}</p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 7. Visual Equation / Cause -> Result */}
      {type === 'equation' && (
        <div className="flex flex-wrap items-center justify-center gap-2 py-2">
          {items.map((item, idx) => {
            const show = isVisible(idx, items.length);
            const isResult = idx === items.length - 1;
            return (
              <React.Fragment key={idx}>
                {idx > 0 && (
                  <span className="text-white/80 shrink-0">
                    {isResult ? (
                      <Equal className="w-4 h-4" style={{ color: accentHex }} />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                  </span>
                )}
                <div
                  style={
                    isResult
                      ? { backgroundColor: `${accentHex}30`, borderColor: accentHex }
                      : undefined
                  }
                  className={`rounded-xl px-3 py-2 text-center border transition-all duration-500 max-w-[140px] ${
                    isResult ? '' : 'bg-white/[0.06] border-white/15'
                  } ${show ? 'opacity-100 scale-100' : 'opacity-20 scale-90'}`}
                >
                  <p className="text-xs font-extrabold text-white">{item.label}</p>
                  {item.detail && (
                    <p className="text-[10px] text-slate-300 leading-snug mt-0.5">{item.detail}</p>
                  )}
                </div>
              </React.Fragment>
            );
          })}
          {items.length === 2 && (
            <span className="hidden" aria-hidden="true">
              <ArrowLeft />
            </span>
          )}
        </div>
      )}
    </div>
  );
}

const DIAGRAM_TYPE_SHORT_LABEL: Record<string, string> = {
  steps: 'خطوات متسلسلة',
  cycle: 'دورة مستمرة',
  compare: 'مقارنة',
  timeline: 'خط زمني',
  hierarchy: 'هيكل هرمي',
  bars: 'رسم بياني',
  equation: 'معادلة بصرية',
};

// ==================== Canvas 2D Export Renderer (1280×720 .webm) ====================

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const test = current ? `${current} ${w}` : w;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function drawLessonDiagramOnCanvas(
  ctx: CanvasRenderingContext2D,
  slide: LessonSlide,
  accentHex: string,
  x: number,
  y: number,
  w: number,
  h: number,
  progress: number
) {
  if (!hasSlideDiagram(slide)) return;
  const items: LessonDiagramItem[] = (slide.diagramItems || []).slice(0, 5);
  const type = slide.diagramType!;

  ctx.save();
  roundedRect(ctx, x, y, w, h, 22);
  ctx.fillStyle = 'rgba(2, 6, 23, 0.42)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Header
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 22px "Cairo", "Tajawal", sans-serif';
  ctx.fillText((slide.diagramTitle || 'رسم توضيحي').slice(0, 34), x + w - 22, y + 36);

  ctx.textAlign = 'left';
  ctx.fillStyle = accentHex;
  ctx.font = '700 16px "Cairo", "Tajawal", sans-serif';
  ctx.fillText(DIAGRAM_TYPE_SHORT_LABEL[type] || 'مخطط', x + 22, y + 34);

  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(x + 20, y + 50, w - 40, 1.5);

  const innerX = x + 22;
  const innerY = y + 66;
  const innerW = w - 44;
  const innerH = h - 84;

  const itemAlpha = (idx: number) =>
    Math.max(0.15, Math.min(1, (progress - (0.05 + idx * 0.14)) / 0.18));

  if (type === 'bars') {
    const gap = 14;
    const rowH = Math.min(68, (innerH - gap * (items.length - 1)) / items.length);
    items.forEach((item, idx) => {
      const a = itemAlpha(idx);
      const val =
        typeof item.value === 'number'
          ? Math.max(8, Math.min(100, item.value))
          : Math.max(25, 90 - idx * 18);
      const ry = innerY + idx * (rowH + gap);

      ctx.save();
      ctx.globalAlpha = a;
      ctx.textAlign = 'right';
      ctx.fillStyle = '#f1f5f9';
      ctx.font = '700 19px "Cairo", "Tajawal", sans-serif';
      ctx.fillText(item.label.slice(0, 28), innerX + innerW, ry + 22);

      ctx.textAlign = 'left';
      ctx.fillStyle = accentHex;
      ctx.font = '800 18px "IBM Plex Mono", sans-serif';
      ctx.fillText(`${val}%`, innerX, ry + 22);

      roundedRect(ctx, innerX, ry + 32, innerW, 18, 9);
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fill();

      const barW = Math.max(18, innerW * (val / 100) * Math.min(1, a * 1.1));
      roundedRect(ctx, innerX + innerW - barW, ry + 32, barW, 18, 9);
      ctx.fillStyle = accentHex;
      ctx.fill();
      ctx.restore();
    });
  } else if (type === 'cycle') {
    const cx = innerX + innerW / 2;
    const cy = innerY + innerH / 2 - 4;
    const r = Math.min(innerW, innerH) * 0.31;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = `${accentHex}66`;
    ctx.lineWidth = 4;
    ctx.setLineDash([10, 7]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, progress * 1.3));
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 5;
    ctx.stroke();

    items.forEach((item, idx) => {
      const a = itemAlpha(idx);
      const ang = (idx / items.length) * Math.PI * 2 - Math.PI / 2;
      const nx = cx + Math.cos(ang) * r;
      const ny = cy + Math.sin(ang) * r;
      const bw = 136;
      const bh = 48;

      ctx.save();
      ctx.globalAlpha = a;
      roundedRect(ctx, nx - bw / 2, ny - bh / 2, bw, bh, 12);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 16px "Cairo", "Tajawal", sans-serif';
      ctx.fillText(`${idx + 1}. ${item.label.slice(0, 14)}`, nx, ny + 6);
      ctx.restore();
    });
    ctx.restore();
  } else if (type === 'compare') {
    const cols = 2;
    const gap = 14;
    const cw = (innerW - gap) / cols;
    const rows = Math.ceil(items.length / cols);
    const ch = Math.min(130, (innerH - gap * (rows - 1)) / Math.max(1, rows));
    items.forEach((item, idx) => {
      const a = itemAlpha(idx);
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const bx = innerX + (col === 0 ? cw + gap : 0);
      const by = innerY + row * (ch + gap);
      const clr = idx % 2 === 0 ? accentHex : '#38bdf8';

      ctx.save();
      ctx.globalAlpha = a;
      roundedRect(ctx, bx, by, cw, ch, 14);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.strokeStyle = clr;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = 'right';
      ctx.fillStyle = clr;
      ctx.font = '800 18px "Cairo", "Tajawal", sans-serif';
      ctx.fillText(item.label.slice(0, 18), bx + cw - 14, by + 30);

      if (item.detail) {
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '600 15px "Cairo", "Tajawal", sans-serif';
        const dLines = wrapCanvasText(ctx, item.detail, cw - 28).slice(0, 3);
        dLines.forEach((dl, li) => {
          ctx.fillText(dl, bx + cw - 14, by + 56 + li * 22);
        });
      }
      ctx.restore();
    });
  } else if (type === 'hierarchy') {
    const root = items[0];
    const children = items.slice(1);
    const rw = Math.min(innerW - 40, 280);
    const rh = 64;
    const rx = innerX + (innerW - rw) / 2;
    const ry = innerY + 12;

    roundedRect(ctx, rx, ry, rw, rh, 14);
    ctx.fillStyle = `${accentHex}33`;
    ctx.fill();
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 19px "Cairo", "Tajawal", sans-serif';
    ctx.fillText(root.label.slice(0, 22), innerX + innerW / 2, ry + 38);

    const midY = ry + rh + 28;
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(innerX + innerW / 2, ry + rh);
    ctx.lineTo(innerX + innerW / 2, midY);
    ctx.stroke();

    const gap = 12;
    const cw = (innerW - gap * (children.length - 1)) / Math.max(1, children.length);
    const cy = midY + 26;
    const ch = Math.min(126, innerH - (cy - innerY) - 8);

    children.forEach((child, idx) => {
      const a = itemAlpha(idx + 1);
      const bx = innerX + innerW - (idx + 1) * cw - idx * gap;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.moveTo(innerX + innerW / 2, midY);
      ctx.lineTo(bx + cw / 2, midY);
      ctx.lineTo(bx + cw / 2, cy);
      ctx.strokeStyle = `${accentHex}aa`;
      ctx.lineWidth = 2;
      ctx.stroke();

      roundedRect(ctx, bx, cy, cw, ch, 14);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = accentHex;
      ctx.font = '800 16px "Cairo", "Tajawal", sans-serif';
      ctx.fillText(child.label.slice(0, 14), bx + cw / 2, cy + 32);

      if (child.detail) {
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '600 13px "Cairo", "Tajawal", sans-serif';
        const dLines = wrapCanvasText(ctx, child.detail, cw - 16).slice(0, 3);
        dLines.forEach((dl, li) => {
          ctx.fillText(dl, bx + cw / 2, cy + 56 + li * 19);
        });
      }
      ctx.restore();
    });
  } else if (type === 'equation') {
    const gap = 34;
    const bw = (innerW - gap * (items.length - 1)) / items.length;
    const bh = 120;
    const by = innerY + (innerH - bh) / 2;
    items.forEach((item, idx) => {
      const a = itemAlpha(idx);
      const bx = innerX + innerW - (idx + 1) * bw - idx * gap;
      const isResult = idx === items.length - 1;
      ctx.save();
      ctx.globalAlpha = a;
      roundedRect(ctx, bx, by, bw, bh, 16);
      ctx.fillStyle = isResult ? `${accentHex}33` : 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.strokeStyle = isResult ? accentHex : 'rgba(255,255,255,0.25)';
      ctx.lineWidth = isResult ? 3 : 2;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 18px "Cairo", "Tajawal", sans-serif';
      const lLines = wrapCanvasText(ctx, item.label, bw - 18).slice(0, 2);
      lLines.forEach((ll, li) => {
        ctx.fillText(ll, bx + bw / 2, by + 48 + li * 24);
      });

      if (idx > 0) {
        ctx.fillStyle = accentHex;
        ctx.font = '800 30px "IBM Plex Mono", sans-serif';
        ctx.fillText(isResult ? '=' : '+', bx + bw + gap / 2, by + bh / 2 + 10);
      }
      ctx.restore();
    });
  } else {
    // steps & timeline vertical flow
    const gap = 20;
    const bh = Math.min(72, (innerH - gap * (items.length - 1)) / items.length);
    items.forEach((item, idx) => {
      const a = itemAlpha(idx);
      const by = innerY + idx * (bh + gap);
      ctx.save();
      ctx.globalAlpha = a;
      roundedRect(ctx, innerX, by, innerW, bh, 14);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Badge circle
      ctx.beginPath();
      ctx.arc(innerX + innerW - 26, by + bh / 2, 16, 0, Math.PI * 2);
      ctx.fillStyle = accentHex;
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 16px "IBM Plex Mono", sans-serif';
      ctx.fillText(String(idx + 1), innerX + innerW - 26, by + bh / 2 + 6);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 18px "Cairo", "Tajawal", sans-serif';
      ctx.fillText(item.label.slice(0, 28), innerX + innerW - 54, by + 28);

      if (item.detail) {
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '600 15px "Cairo", "Tajawal", sans-serif';
        ctx.fillText(item.detail.slice(0, 44), innerX + innerW - 54, by + 52);
      }

      if (idx < items.length - 1) {
        ctx.strokeStyle = accentHex;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(innerX + innerW / 2, by + bh + 2);
        ctx.lineTo(innerX + innerW / 2, by + bh + gap - 4);
        ctx.stroke();
      }
      ctx.restore();
    });
  }

  ctx.restore();
}
