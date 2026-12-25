// Pure TypeScript strict allowlist sanitizer for AI-generated educational SVG scenes.
// Works identically in both Node.js (server/Vercel) and browser environments.

const ALLOWED_TAGS = new Set([
  'svg',
  'g',
  'rect',
  'circle',
  'ellipse',
  'path',
  'polygon',
  'polyline',
  'line',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'title',
]);

const VOID_TAGS = new Set([
  'rect',
  'circle',
  'ellipse',
  'path',
  'polygon',
  'polyline',
  'line',
  'stop',
]);

const ALLOWED_ATTRS = new Set([
  'xmlns',
  'viewbox',
  'width',
  'height',
  'preserveaspectratio',
  'id',
  'd',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'points',
  'transform',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'fill-rule',
  'clip-rule',
  'clip-path',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'fx',
  'fy',
]);

const ATTR_CANONICAL: Record<string, string> = {
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  clippath: 'clipPath',
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
};

const MAX_SVG_LENGTH = 35_000;

function isSafeAttrValue(name: string, value: string): boolean {
  const v = value.trim();
  if (!v || v.length > 4000) return false;
  const lower = v.toLowerCase();
  if (
    lower.includes('javascript:') ||
    lower.includes('vbscript:') ||
    lower.includes('data:') ||
    lower.includes('expression(') ||
    lower.includes('http://') ||
    lower.includes('https://') ||
    lower.includes('//') ||
    lower.includes('<') ||
    lower.includes('>')
  ) {
    // Allow exact xmlns URI only on xmlns attr
    if (name === 'xmlns' && lower === 'http://www.w3.org/2000/svg') {
      return true;
    }
    return false;
  }

  // url(...) is ONLY allowed for local fragment references like url(#grad1)
  if (lower.includes('url(')) {
    const urls = lower.match(/url\([^)]*\)/g) || [];
    for (const u of urls) {
      if (!/^url\(\s*['"]?#[a-z0-9_-]+['"]?\s*\)$/i.test(u)) {
        return false;
      }
    }
  }

  return true;
}

function escapeAttrValue(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Strips any unsafe tags/attributes/text/scripts from an SVG string and normalizes
 * root attributes to a safe 16:9 vector illustration (viewBox="0 0 640 360").
 * Returns empty string if input does not contain a valid safe <svg>...</svg>.
 */
export function sanitizeSceneSvg(rawInput: string): string {
  if (typeof rawInput !== 'string') return '';
  let trimmed = rawInput
    .replace(/^\uFEFF/, '')
    .replace(/```(?:svg|xml|html)?\s*/gi, '')
    .replace(/\s*```$/gi, '')
    .trim();

  const startIdx = trimmed.search(/<svg[\s>]/i);
  const endIdx = trimmed.toLowerCase().lastIndexOf('</svg>');
  if (startIdx < 0 || endIdx <= startIdx) return '';

  trimmed = trimmed.slice(startIdx, endIdx + 6);
  // Strip comments, CDATA, processing instructions, doctypes, and dangerous paired tags entirely
  trimmed = trimmed
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!doctype[\s\S]*?>/gi, '')
    .replace(/<(script|style|foreignobject|iframe|object|embed|text|tspan|a|image|use)[\s\S]*?<\/\1>/gi, '');

  const out: string[] = [];
  const stack: string[] = [];
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^<>]*?)?)\s*(\/?)>/g;

  let match: RegExpExecArray | null;
  let elementCount = 0;

  while ((match = tagRegex.exec(trimmed)) !== null) {
    const rawFull = match[0];
    const isClosing = rawFull.startsWith('</');
    const tagLower = match[1].toLowerCase();
    const rawAttrs = match[2] || '';
    const selfClose = match[3] === '/' || VOID_TAGS.has(tagLower);

    if (!ALLOWED_TAGS.has(tagLower)) {
      continue;
    }

    const canonicalTag = ATTR_CANONICAL[tagLower] || tagLower;

    if (isClosing) {
      const idx = stack.lastIndexOf(tagLower);
      if (idx >= 0) {
        while (stack.length > idx) {
          const popped = stack.pop()!;
          out.push(`</${ATTR_CANONICAL[popped] || popped}>`);
        }
      }
      continue;
    }

    elementCount += 1;
    if (elementCount > 400) break;

    const cleanAttrs: string[] = [];
    const seenAttrs = new Set<string>();
    const attrRegex = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let attrMatch: RegExpExecArray | null;

    while ((attrMatch = attrRegex.exec(rawAttrs)) !== null) {
      const attrLower = attrMatch[1].toLowerCase();
      if (!ALLOWED_ATTRS.has(attrLower)) continue;
      if (attrLower.startsWith('on')) continue;
      if (seenAttrs.has(attrLower)) continue;
      const val = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
      if (!isSafeAttrValue(attrLower, val)) continue;

      seenAttrs.add(attrLower);
      const outName = ATTR_CANONICAL[attrLower] || attrLower;
      cleanAttrs.push(`${outName}="${escapeAttrValue(val)}"`);
    }

    if (tagLower === 'svg') {
      // Enforce consistent 16:9 root dimensions and namespace (idempotent — zero duplicate attrs)
      const filtered = cleanAttrs.filter(
        (a) =>
          !/^xmlns=/i.test(a) &&
          !/^viewBox=/i.test(a) &&
          !/^width=/i.test(a) &&
          !/^height=/i.test(a) &&
          !/^preserveAspectRatio=/i.test(a)
      );
      const hasOriginalViewBox = cleanAttrs.find((a) => /^viewBox=/i.test(a));
      const rootAttrs = [
        'xmlns="http://www.w3.org/2000/svg"',
        hasOriginalViewBox || 'viewBox="0 0 640 360"',
        'width="640"',
        'height="360"',
        'preserveAspectRatio="xMidYMid slice"',
        ...filtered,
      ];
      out.push(`<svg ${rootAttrs.join(' ')}>`);
      stack.push('svg');
      continue;
    }

    const attrPart = cleanAttrs.length > 0 ? ` ${cleanAttrs.join(' ')}` : '';
    if (selfClose) {
      out.push(`<${canonicalTag}${attrPart}/>`);
    } else {
      out.push(`<${canonicalTag}${attrPart}>`);
      stack.push(tagLower);
    }
  }

  while (stack.length > 0) {
    const popped = stack.pop()!;
    out.push(`</${ATTR_CANONICAL[popped] || popped}>`);
  }

  const finalSvg = out.join('');
  if (
    !finalSvg.startsWith('<svg ') ||
    !finalSvg.endsWith('</svg>') ||
    finalSvg.length > MAX_SVG_LENGTH ||
    elementCount < 4
  ) {
    return '';
  }

  return finalSvg;
}

/**
 * Encodes a sanitized SVG string as a safe data URL for use exclusively inside <img src=...>.
 */
export function sceneSvgToDataUrl(svg: string): string {
  const clean = sanitizeSceneSvg(svg);
  if (!clean) return '';
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(clean)}`;
}
