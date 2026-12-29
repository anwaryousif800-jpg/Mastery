export interface CopyPasteGuardOptions {
  blocked: boolean;
  /**
   * When true (active exam room), copy/cut/paste/drop/shortcuts are blocked even inside inputs/textareas
   * while still allowing normal typing and caret placement.
   * When false (global app policy outside an exam), page text selection/copying/contextmenu are blocked
   * while admin/teacher inputs remain usable for typing and pasting links/content.
   */
  strictInputs: boolean;
}

const ACTIVE_CLASS = 'itqan-no-copy';
const STRICT_INPUTS_CLASS = 'itqan-no-copy-strict-inputs';

let guardAttached = false;
let currentOptions: CopyPasteGuardOptions = { blocked: false, strictInputs: false };
let activeExamOverride: CopyPasteGuardOptions | null = null;
let globalPolicy: CopyPasteGuardOptions = { blocked: false, strictInputs: false };

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[contenteditable="true"], [contenteditable=""]')) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) {
    const type = (target.type || 'text').toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
  }
  return Boolean(target.closest('input, textarea'));
}

function shouldBlockTarget(target: EventTarget | null): boolean {
  if (!currentOptions.blocked) return false;
  if (currentOptions.strictInputs) return true;
  return !isEditableTarget(target);
}

function clearSelectionIfNeeded() {
  try {
    const sel = window.getSelection?.();
    if (!sel || sel.isCollapsed) return;
    if (!currentOptions.strictInputs) {
      const anchor = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
      if (anchor && isEditableTarget(anchor)) return;
    }
    sel.removeAllRanges();
  } catch {
    // Ignore selection errors in restricted WebViews
  }
}

function handleBlockedClipboardEvent(e: Event) {
  if (!shouldBlockTarget(e.target)) return;
  e.preventDefault();
  e.stopPropagation();
  if (e instanceof ClipboardEvent && (e.type === 'copy' || e.type === 'cut')) {
    try {
      e.clipboardData?.setData('text/plain', '');
    } catch {
      // Ignore if clipboard write is blocked
    }
  }
  clearSelectionIfNeeded();
}

function handleContextMenu(e: Event) {
  if (!shouldBlockTarget(e.target)) return;
  e.preventDefault();
  e.stopPropagation();
}

function handleSelectStart(e: Event) {
  if (!currentOptions.blocked) return;
  if (isEditableTarget(e.target)) return; // Allow caret focus/typing inside inputs; clipboard events handle copy/paste blocking
  e.preventDefault();
  e.stopPropagation();
}

function handleDragStart(e: Event) {
  if (!shouldBlockTarget(e.target)) return;
  e.preventDefault();
  e.stopPropagation();
}

function handleDrop(e: Event) {
  if (!shouldBlockTarget(e.target)) return;
  e.preventDefault();
  e.stopPropagation();
}

function handleBeforeInput(e: Event) {
  if (!currentOptions.blocked) return;
  const inputEvt = e as InputEvent;
  const inputType = inputEvt.inputType || '';
  if (
    inputType === 'insertFromPaste' ||
    inputType === 'insertFromPasteAsQuotation' ||
    inputType === 'insertFromDrop'
  ) {
    if (shouldBlockTarget(e.target)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }
}

function handleKeyDown(e: KeyboardEvent) {
  if (!currentOptions.blocked) return;
  const key = (e.key || '').toLowerCase();
  const isMod = e.ctrlKey || e.metaKey;

  const isCopyShortcut = isMod && (key === 'c' || key === 'x' || key === 'insert');
  const isPasteShortcut = (isMod && key === 'v') || (e.shiftKey && key === 'insert');
  const isSelectAllShortcut = isMod && key === 'a';
  const isSaveOrSourceShortcut = isMod && (key === 's' || key === 'u' || key === 'p');

  if (isCopyShortcut || isPasteShortcut || isSelectAllShortcut || isSaveOrSourceShortcut) {
    if (isSaveOrSourceShortcut || shouldBlockTarget(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      if (isCopyShortcut || isSelectAllShortcut) {
        clearSelectionIfNeeded();
      }
    }
  }
}

function handleSelectionChange() {
  if (!currentOptions.blocked || currentOptions.strictInputs) return;
  const active = document.activeElement;
  if (active && isEditableTarget(active)) return;
  clearSelectionIfNeeded();
}

function syncListeners() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const shouldAttach = currentOptions.blocked;
  const root = document.documentElement;
  const body = document.body;

  if (shouldAttach) {
    root.classList.add(ACTIVE_CLASS);
    body?.classList.add(ACTIVE_CLASS);
    if (currentOptions.strictInputs) {
      root.classList.add(STRICT_INPUTS_CLASS);
      body?.classList.add(STRICT_INPUTS_CLASS);
    } else {
      root.classList.remove(STRICT_INPUTS_CLASS);
      body?.classList.remove(STRICT_INPUTS_CLASS);
    }
    clearSelectionIfNeeded();
  } else {
    root.classList.remove(ACTIVE_CLASS, STRICT_INPUTS_CLASS);
    body?.classList.remove(ACTIVE_CLASS, STRICT_INPUTS_CLASS);
  }

  if (shouldAttach && !guardAttached) {
    document.addEventListener('copy', handleBlockedClipboardEvent, true);
    document.addEventListener('cut', handleBlockedClipboardEvent, true);
    document.addEventListener('paste', handleBlockedClipboardEvent, true);
    document.addEventListener('contextmenu', handleContextMenu, true);
    document.addEventListener('selectstart', handleSelectStart, true);
    document.addEventListener('dragstart', handleDragStart, true);
    document.addEventListener('drop', handleDrop, true);
    document.addEventListener('beforeinput', handleBeforeInput, true);
    document.addEventListener('selectionchange', handleSelectionChange, true);
    window.addEventListener('keydown', handleKeyDown, true);
    guardAttached = true;
  } else if (!shouldAttach && guardAttached) {
    document.removeEventListener('copy', handleBlockedClipboardEvent, true);
    document.removeEventListener('cut', handleBlockedClipboardEvent, true);
    document.removeEventListener('paste', handleBlockedClipboardEvent, true);
    document.removeEventListener('contextmenu', handleContextMenu, true);
    document.removeEventListener('selectstart', handleSelectStart, true);
    document.removeEventListener('dragstart', handleDragStart, true);
    document.removeEventListener('drop', handleDrop, true);
    document.removeEventListener('beforeinput', handleBeforeInput, true);
    document.removeEventListener('selectionchange', handleSelectionChange, true);
    window.removeEventListener('keydown', handleKeyDown, true);
    guardAttached = false;
  }
}

function applyEffectiveOptions() {
  currentOptions = activeExamOverride ?? globalPolicy;
  syncListeners();
}

export function setGlobalCopyPastePolicy(blocked: boolean) {
  globalPolicy = { blocked, strictInputs: false };
  applyEffectiveOptions();
}

export function setExamCopyPasteOverride(blocked: boolean) {
  activeExamOverride = { blocked, strictInputs: true };
  applyEffectiveOptions();
}

export function clearExamCopyPasteOverride() {
  activeExamOverride = null;
  applyEffectiveOptions();
}
