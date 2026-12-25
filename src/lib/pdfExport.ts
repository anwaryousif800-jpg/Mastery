export interface PdfSubmissionRow {
  studentName: string;
  studentCode: string;
  quizTitle: string;
  score: number | string;
  totalPoints: number | string;
  status: 'completed' | 'disqualified' | 'in_progress' | string;
  completedAtText: string;
}

export interface SubmissionsPdfReportInput {
  teacherName: string;
  exportDateText: string;
  rows: PdfSubmissionRow[];
}

interface ColumnDef {
  key: 'index' | 'studentName' | 'studentCode' | 'quizTitle' | 'score' | 'status' | 'completedAt';
  label: string;
  width: number;
  align: 'center' | 'right';
}

const PAGE_WIDTH = 1240; // A4 portrait at 150 DPI
const PAGE_HEIGHT = 1754;
const MARGIN_X = 56;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2; // 1128px
const TOP_MARGIN = 52;
const BOTTOM_MARGIN = 76;
const HEADER_ROW_HEIGHT = 48;
const FONT_FAMILY = 'Cairo, "Segoe UI", Tahoma, Arial, sans-serif';

// Ordered from RIGHT to LEFT for Arabic RTL table layout (sum = 1128px)
const COLUMNS: ColumnDef[] = [
  { key: 'index', label: '#', width: 58, align: 'center' },
  { key: 'studentName', label: 'اسم الطالب', width: 255, align: 'right' },
  { key: 'studentCode', label: 'الكود', width: 120, align: 'center' },
  { key: 'quizTitle', label: 'الاختبار', width: 280, align: 'right' },
  { key: 'score', label: 'الدرجة', width: 115, align: 'center' },
  { key: 'status', label: 'الحالة', width: 115, align: 'center' },
  { key: 'completedAt', label: 'الانتهاء', width: 185, align: 'center' },
];

function waitForFontsBrief(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document) || !document.fonts?.ready) {
    return Promise.resolve();
  }
  return Promise.race([
    document.fonts.ready.then(() => undefined).catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, 400)),
  ]);
}

function getColumnRects(): Array<ColumnDef & { left: number; right: number; center: number }> {
  let cursorRight = PAGE_WIDTH - MARGIN_X;
  return COLUMNS.map((col) => {
    const right = cursorRight;
    const left = right - col.width;
    cursorRight = left;
    return { ...col, left, right, center: (left + right) / 2 };
  });
}

function breakLongWord(ctx: CanvasRenderingContext2D, word: string, maxWidth: number): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const ch of Array.from(word)) {
    const test = current + ch;
    if (current && ctx.measureText(test).width > maxWidth) {
      chunks.push(current);
      current = ch;
    } else {
      current = test;
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [word];
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 4
): string[] {
  const normalized = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return ['-'];

  const rawWords = normalized.split(' ');
  const words: string[] = [];
  for (const word of rawWords) {
    if (ctx.measureText(word).width > maxWidth) {
      words.push(...breakLongWord(ctx, word, maxWidth));
    } else {
      words.push(word);
    }
  }

  const lines: string[] = [];
  let currentLine = '';
  for (const word of words) {
    const candidate = currentLine ? `${currentLine} ${word}` : word;
    if (currentLine && ctx.measureText(candidate).width > maxWidth) {
      lines.push(currentLine);
      currentLine = word;
      if (lines.length === maxLines - 1) break;
    } else {
      currentLine = candidate;
    }
  }

  if (currentLine && lines.length < maxLines) {
    lines.push(currentLine);
  }

  // Append ellipsis if truncated
  const consumedWords = lines.join(' ').split(' ').length;
  if (consumedWords < words.length && lines.length > 0) {
    let last = lines[lines.length - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[lines.length - 1] = `${last}…`;
  }

  return lines.length > 0 ? lines : ['-'];
}

function getStatusMeta(status: string): { label: string; color: string; bg: string } {
  if (status === 'completed') {
    return { label: 'مكتمل', color: '#0f766e', bg: '#ccfbf1' };
  }
  if (status === 'disqualified') {
    return { label: 'مستبعد', color: '#b91c1c', bg: '#fee2e2' };
  }
  return { label: 'قيد الحل', color: '#b45309', bg: '#fef3c7' };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function createPageCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_WIDTH;
  canvas.height = PAGE_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('CANVAS_UNAVAILABLE');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
  ctx.direction = 'rtl';
  ctx.textBaseline = 'middle';
  return { canvas, ctx };
}

function drawFirstPageHeader(
  ctx: CanvasRenderingContext2D,
  input: SubmissionsPdfReportInput
): number {
  const { rows } = input;
  const completedCount = rows.filter((r) => r.status === 'completed').length;
  const disqualifiedCount = rows.filter((r) => r.status === 'disqualified').length;
  const inProgressCount = rows.length - completedCount - disqualifiedCount;

  // Top gradient brand band
  const bandHeight = 112;
  const grad = ctx.createLinearGradient(MARGIN_X, TOP_MARGIN, PAGE_WIDTH - MARGIN_X, TOP_MARGIN);
  grad.addColorStop(0, '#0c4a6e');
  grad.addColorStop(1, '#0284c7');
  drawRoundedRect(ctx, MARGIN_X, TOP_MARGIN, CONTENT_WIDTH, bandHeight, 14);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 32px ${FONT_FAMILY}`;
  ctx.fillText('تقرير نتائج الطلاب — منصة إتقان', PAGE_WIDTH - MARGIN_X - 28, TOP_MARGIN + 42);

  ctx.fillStyle = '#e0f2fe';
  ctx.font = `500 18px ${FONT_FAMILY}`;
  const metaText = `المعلم: ${input.teacherName || '-'}   |   تاريخ التصدير: ${input.exportDateText}   |   إجمالي السجلات: ${rows.length}`;
  ctx.fillText(metaText, PAGE_WIDTH - MARGIN_X - 28, TOP_MARGIN + 82);

  // KPI cards row
  const kpiY = TOP_MARGIN + bandHeight + 18;
  const kpiGap = 16;
  const kpiW = (CONTENT_WIDTH - kpiGap * 3) / 4;
  const kpiH = 74;
  const kpis = [
    { label: 'إجمالي السجلات', value: String(rows.length), color: '#0369a1', bg: '#f0f9ff', border: '#bae6fd' },
    { label: 'مكتمل', value: String(completedCount), color: '#0f766e', bg: '#f0fdfa', border: '#99f6e4' },
    { label: 'قيد الحل', value: String(inProgressCount), color: '#b45309', bg: '#fffbeb', border: '#fde68a' },
    { label: 'مستبعد', value: String(disqualifiedCount), color: '#b91c1c', bg: '#fef2f2', border: '#fecaca' },
  ];

  kpis.forEach((kpi, idx) => {
    const right = PAGE_WIDTH - MARGIN_X - idx * (kpiW + kpiGap);
    const left = right - kpiW;
    drawRoundedRect(ctx, left, kpiY, kpiW, kpiH, 10);
    ctx.fillStyle = kpi.bg;
    ctx.fill();
    ctx.strokeStyle = kpi.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#475569';
    ctx.font = `600 15px ${FONT_FAMILY}`;
    ctx.fillText(kpi.label, left + kpiW / 2, kpiY + 24);

    ctx.fillStyle = kpi.color;
    ctx.font = `800 26px ${FONT_FAMILY}`;
    ctx.fillText(kpi.value, left + kpiW / 2, kpiY + 52);
  });

  return kpiY + kpiH + 22;
}

function drawContinuationHeader(
  ctx: CanvasRenderingContext2D,
  input: SubmissionsPdfReportInput
): number {
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.fillStyle = '#0c4a6e';
  ctx.font = `700 20px ${FONT_FAMILY}`;
  ctx.fillText(
    `تقرير نتائج الطلاب — منصة إتقان (تابع) | المعلم: ${input.teacherName || '-'}`,
    PAGE_WIDTH - MARGIN_X,
    TOP_MARGIN + 18
  );
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, TOP_MARGIN + 38);
  ctx.lineTo(PAGE_WIDTH - MARGIN_X, TOP_MARGIN + 38);
  ctx.stroke();
  return TOP_MARGIN + 52;
}

function drawTableHeader(
  ctx: CanvasRenderingContext2D,
  colRects: ReturnType<typeof getColumnRects>,
  y: number
): number {
  ctx.fillStyle = '#0284c7';
  ctx.fillRect(MARGIN_X, y, CONTENT_WIDTH, HEADER_ROW_HEIGHT);

  ctx.direction = 'rtl';
  ctx.font = `700 17px ${FONT_FAMILY}`;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#0369a1';
  ctx.lineWidth = 1;

  for (const col of colRects) {
    ctx.strokeRect(col.left, y, col.width, HEADER_ROW_HEIGHT);
    if (col.align === 'center') {
      ctx.textAlign = 'center';
      ctx.fillText(col.label, col.center, y + HEADER_ROW_HEIGHT / 2);
    } else {
      ctx.textAlign = 'right';
      ctx.fillText(col.label, col.right - 14, y + HEADER_ROW_HEIGHT / 2);
    }
  }

  return y + HEADER_ROW_HEIGHT;
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  pageNumber: number,
  totalPages: number
) {
  const lineY = PAGE_HEIGHT - BOTTOM_MARGIN + 14;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, lineY);
  ctx.lineTo(PAGE_WIDTH - MARGIN_X, lineY);
  ctx.stroke();

  ctx.direction = 'rtl';
  ctx.fillStyle = '#64748b';
  ctx.font = `500 14px ${FONT_FAMILY}`;

  ctx.textAlign = 'right';
  ctx.fillText(
    'تم إنشاء هذا التقرير بواسطة منصة إتقان — JoTech (م. يوسف أنور فتحي)',
    PAGE_WIDTH - MARGIN_X,
    lineY + 26
  );

  ctx.textAlign = 'left';
  ctx.fillText(`صفحة ${pageNumber} من ${totalPages}`, MARGIN_X, lineY + 26);
}

/**
 * Generates an Arabic RTL PDF report purely via high-DPI HTML5 Canvas + jsPDF.
 * Avoids html2canvas/html2pdf.js completely so Tailwind v4 oklch() colors and
 * cross-document iframe issues can never break export on Chrome or Android WebViews.
 */
export async function generateSubmissionsPdfBlob(
  input: SubmissionsPdfReportInput
): Promise<Blob> {
  await waitForFontsBrief();

  const colRects = getColumnRects();
  const studentCol = colRects.find((c) => c.key === 'studentName')!;
  const quizCol = colRects.find((c) => c.key === 'quizTitle')!;
  const maxBodyY = PAGE_HEIGHT - BOTTOM_MARGIN;

  // Measure pass using a scratch context
  const pages: Array<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }> = [];
  let page = createPageCanvas();
  pages.push(page);

  let y = drawFirstPageHeader(page.ctx, input);
  y = drawTableHeader(page.ctx, colRects, y);

  if (input.rows.length === 0) {
    const emptyH = 96;
    page.ctx.fillStyle = '#f8fafc';
    page.ctx.fillRect(MARGIN_X, y, CONTENT_WIDTH, emptyH);
    page.ctx.strokeStyle = '#cbd5e1';
    page.ctx.lineWidth = 1;
    page.ctx.strokeRect(MARGIN_X, y, CONTENT_WIDTH, emptyH);
    page.ctx.direction = 'rtl';
    page.ctx.textAlign = 'center';
    page.ctx.fillStyle = '#64748b';
    page.ctx.font = `600 18px ${FONT_FAMILY}`;
    page.ctx.fillText(
      'لا توجد نتائج مطابقة للعرض حالياً',
      PAGE_WIDTH / 2,
      y + emptyH / 2
    );
  } else {
    input.rows.forEach((row, index) => {
      const ctxForMeasure = page.ctx;
      ctxForMeasure.font = `700 16px ${FONT_FAMILY}`;
      const nameLines = wrapTextLines(ctxForMeasure, row.studentName, studentCol.width - 26, 3);
      ctxForMeasure.font = `500 15px ${FONT_FAMILY}`;
      const quizLines = wrapTextLines(ctxForMeasure, row.quizTitle, quizCol.width - 26, 3);
      const maxLines = Math.max(1, nameLines.length, quizLines.length);
      const lineHeight = 23;
      const rowHeight = Math.max(46, maxLines * lineHeight + 18);

      if (y + rowHeight > maxBodyY) {
        page = createPageCanvas();
        pages.push(page);
        y = drawContinuationHeader(page.ctx, input);
        y = drawTableHeader(page.ctx, colRects, y);
      }

      const ctx = page.ctx;
      const rowBg = index % 2 === 0 ? '#ffffff' : '#f8fafc';
      ctx.fillStyle = rowBg;
      ctx.fillRect(MARGIN_X, y, CONTENT_WIDTH, rowHeight);

      ctx.direction = 'rtl';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;

      const statusMeta = getStatusMeta(row.status);
      const rowCenterY = y + rowHeight / 2;

      for (const col of colRects) {
        ctx.strokeRect(col.left, y, col.width, rowHeight);

        if (col.key === 'index') {
          ctx.textAlign = 'center';
          ctx.fillStyle = '#475569';
          ctx.font = `600 15px ${FONT_FAMILY}`;
          ctx.fillText(String(index + 1), col.center, rowCenterY);
        } else if (col.key === 'studentName') {
          ctx.textAlign = 'right';
          ctx.fillStyle = '#0f172a';
          ctx.font = `700 16px ${FONT_FAMILY}`;
          const startY = rowCenterY - ((nameLines.length - 1) * lineHeight) / 2;
          nameLines.forEach((line, li) => {
            ctx.fillText(line, col.right - 13, startY + li * lineHeight);
          });
        } else if (col.key === 'studentCode') {
          ctx.textAlign = 'center';
          ctx.fillStyle = '#0f172a';
          ctx.font = `600 15px ${FONT_FAMILY}`;
          ctx.fillText(String(row.studentCode || '-'), col.center, rowCenterY);
        } else if (col.key === 'quizTitle') {
          ctx.textAlign = 'right';
          ctx.fillStyle = '#1e293b';
          ctx.font = `500 15px ${FONT_FAMILY}`;
          const startY = rowCenterY - ((quizLines.length - 1) * lineHeight) / 2;
          quizLines.forEach((line, li) => {
            ctx.fillText(line, col.right - 13, startY + li * lineHeight);
          });
        } else if (col.key === 'score') {
          ctx.textAlign = 'center';
          ctx.fillStyle = '#0c4a6e';
          ctx.font = `700 16px ${FONT_FAMILY}`;
          // Force LTR display for numeric fraction "score / total"
          ctx.save();
          ctx.direction = 'ltr';
          ctx.fillText(`${row.score} / ${row.totalPoints}`, col.center, rowCenterY);
          ctx.restore();
        } else if (col.key === 'status') {
          const pillW = Math.min(col.width - 18, 92);
          const pillH = 28;
          drawRoundedRect(ctx, col.center - pillW / 2, rowCenterY - pillH / 2, pillW, pillH, 8);
          ctx.fillStyle = statusMeta.bg;
          ctx.fill();
          ctx.textAlign = 'center';
          ctx.fillStyle = statusMeta.color;
          ctx.font = `700 14px ${FONT_FAMILY}`;
          ctx.fillText(statusMeta.label, col.center, rowCenterY);
        } else if (col.key === 'completedAt') {
          ctx.textAlign = 'center';
          ctx.fillStyle = '#475569';
          ctx.font = `500 14px ${FONT_FAMILY}`;
          ctx.save();
          ctx.direction = 'ltr';
          ctx.fillText(row.completedAtText || '-', col.center, rowCenterY);
          ctx.restore();
        }
      }

      y += rowHeight;
    });
  }

  // Stamp footers with accurate page count
  pages.forEach((p, idx) => {
    drawFooter(p.ctx, idx + 1, pages.length);
  });

  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pdfW = pdf.internal.pageSize.getWidth();
  const pdfH = pdf.internal.pageSize.getHeight();

  pages.forEach((p, idx) => {
    if (idx > 0) pdf.addPage();
    const imgData = p.canvas.toDataURL('image/jpeg', 0.92);
    pdf.addImage(imgData, 'JPEG', 0, 0, pdfW, pdfH, undefined, 'FAST');
    // Release canvas backing buffer promptly on older mobile WebViews
    p.canvas.width = 0;
    p.canvas.height = 0;
  });

  return pdf.output('blob');
}
