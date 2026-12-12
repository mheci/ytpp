import { clearChildren, createEl, createStyleSheetElement, createSvgIcon } from '@shared/dom';
import { formatTimestamp, parseTimestamp } from '@shared/youtube';
import { validateSubmissionInput } from './api';
import { CATEGORY_LIST, getCategoryMetadata } from './categories';
import type {
  SponsorActionType,
  SponsorBlockResult,
  SponsorCategory,
  SponsorSegment,
  SponsorSegmentSubmission,
} from './types';

const SUBMIT_DRAWER_STYLES = `
:host {
  position: fixed;
  right: 16px;
  bottom: 72px;
  z-index: 2147483000;
  pointer-events: none !important;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}

.ytpp-sb-drawer {
  pointer-events: auto;
  width: min(360px, calc(100vw - 32px));
  background: #000000;
  color: #ffffff;
  border: 1px solid #262626;
  border-radius: 20px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.72);
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ytpp-sb-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ytpp-sb-heading {
  font-size: 14px;
  font-weight: 700;
  color: #ffffff;
  margin: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.ytpp-sb-heading-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #d71921;
  flex-shrink: 0;
}

.ytpp-sb-close {
  appearance: none;
  border: 1px solid #262626;
  background: #111111;
  color: #8c8c8c;
  border-radius: 999px;
  padding: 6px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}

.ytpp-sb-close:hover {
  background: #1a1a1a;
  border-color: #404040;
  color: #ffffff;
}

.ytpp-sb-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.ytpp-sb-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.ytpp-sb-label {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 600;
  color: #8c8c8c;
  text-transform: uppercase;
  letter-spacing: 0.08em;
}

.ytpp-sb-input-group {
  display: flex;
  gap: 6px;
}

.ytpp-sb-input,
.ytpp-sb-select {
  width: 100%;
  box-sizing: border-box;
  background: #111111;
  border: 1px solid #262626;
  border-radius: 10px;
  color: #ffffff;
  padding: 7px 10px;
  font-size: 13px;
}

.ytpp-sb-input {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}

.ytpp-sb-select option {
  background: #111111;
  color: #ffffff;
}

.ytpp-sb-input:focus,
.ytpp-sb-select:focus {
  outline: none;
  border-color: #ffffff;
}

.ytpp-sb-btn {
  appearance: none;
  border: 1px solid #262626;
  background: #111111;
  color: #ffffff;
  border-radius: 999px;
  padding: 7px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background 120ms ease, border-color 120ms ease;
}

.ytpp-sb-btn:hover:not(:disabled) {
  background: #1a1a1a;
  border-color: #404040;
}

.ytpp-sb-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ytpp-sb-btn--primary {
  background: #ffffff;
  border-color: #ffffff;
  color: #000000;
}

.ytpp-sb-btn--primary:hover:not(:disabled) {
  background: #e5e5e5;
  border-color: #e5e5e5;
}

.ytpp-sb-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}

.ytpp-sb-desc {
  font-size: 12px;
  color: #8c8c8c;
  line-height: 1.35;
}

.ytpp-sb-status {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 11.5px;
  padding: 8px 12px;
  border-radius: 10px;
  display: none;
}

.ytpp-sb-status--error {
  display: block;
  background: #111111;
  border: 1px solid #d71921;
  color: #ffffff;
}

.ytpp-sb-status--success {
  display: block;
  background: #111111;
  border: 1px solid #ffffff;
  color: #ffffff;
}

.ytpp-sb-status--info {
  display: block;
  background: #111111;
  border: 1px solid #262626;
  color: #8c8c8c;
}

.ytpp-sb-hidden {
  display: none !important;
}
`;

const SUBMITTABLE_ACTIONS: readonly { readonly id: SponsorActionType; readonly label: string }[] = [
  { id: 'skip', label: 'Skip Segment' },
  { id: 'mute', label: 'Mute Audio' },
  { id: 'poi', label: 'Highlight (Point of Interest)' },
  { id: 'full', label: 'Full Video Label' },
];

export interface SubmitDrawerOptions {
  readonly doc?: Document;
  readonly getCurrentTime: () => number;
  readonly getVideoDuration: () => number;
  readonly seekTo: (timeSeconds: number) => void;
  readonly onSubmit: (
    segment: SponsorSegmentSubmission,
  ) => Promise<SponsorBlockResult<readonly SponsorSegment[]>>;
  readonly onClose?: () => void;
}

/**
 * Interactive Shadow DOM Segment Submission Drawer for SponsorBlock.
 */
export class SponsorBlockSubmitUI {
  private readonly doc: Document;
  private readonly options: SubmitDrawerOptions;

  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private startInput: HTMLInputElement | null = null;
  private endInput: HTMLInputElement | null = null;
  private endFieldEl: HTMLDivElement | null = null;
  private timeRowEl: HTMLDivElement | null = null;
  private categorySelect: HTMLSelectElement | null = null;
  private actionSelect: HTMLSelectElement | null = null;
  private categoryDescEl: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private previewBtn: HTMLButtonElement | null = null;
  private submitBtn: HTMLButtonElement | null = null;

  private previewTimer: ReturnType<typeof setInterval> | null = null;
  private isOpenState = false;
  private isSubmitting = false;

  constructor(options: SubmitDrawerOptions) {
    this.doc = options.doc ?? document;
    this.options = options;
  }

  open(mountRoot?: HTMLElement): void {
    if (this.isOpenState && this.host && this.host.isConnected) {
      return;
    }

    this.close();

    const host = createEl(
      'div',
      {
        className: 'ytpp-sb-submit-host',
        attrs: { 'data-ytpp-sb-submit': 'true' },
        styles: { pointerEvents: 'none' },
      },
      [],
      this.doc,
    );

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.appendChild(createStyleSheetElement(SUBMIT_DRAWER_STYLES, this.doc));

    const drawer = this.buildDrawer();
    shadow.appendChild(drawer);

    const target = mountRoot ?? this.doc.body ?? this.doc.documentElement;
    target.appendChild(host);

    this.host = host;
    this.shadow = shadow;
    this.isOpenState = true;
    this.syncActionUI();
  }

  close(): void {
    this.stopPreview();
    if (this.host && this.host.parentNode) {
      this.host.parentNode.removeChild(this.host);
    }
    this.host = null;
    this.shadow = null;
    this.startInput = null;
    this.endInput = null;
    this.endFieldEl = null;
    this.timeRowEl = null;
    this.categorySelect = null;
    this.actionSelect = null;
    this.categoryDescEl = null;
    this.statusEl = null;
    this.previewBtn = null;
    this.submitBtn = null;
    this.isOpenState = false;
  }

  toggle(mountRoot?: HTMLElement): boolean {
    if (this.isOpenState) {
      this.close();
      return false;
    }
    this.open(mountRoot);
    return true;
  }

  isOpen(): boolean {
    return this.isOpenState;
  }

  getShadowRoot(): ShadowRoot | null {
    return this.shadow;
  }

  readFormInput(): {
    readonly input: SponsorSegmentSubmission | null;
    readonly error: string | null;
  } {
    const category = (this.categorySelect?.value ?? 'sponsor') as SponsorCategory;
    const actionType = (this.actionSelect?.value ?? 'skip') as SponsorActionType;
    const duration = this.options.getVideoDuration();

    let startTime = 0;
    let endTime = 0;

    if (actionType !== 'full') {
      const parsedStart = parseTimestamp(this.startInput?.value ?? '');
      if (parsedStart === null) {
        return { input: null, error: 'Enter a valid start timestamp (e.g. 1:25 or 85.5).' };
      }
      startTime = parsedStart;

      if (actionType === 'poi') {
        endTime = startTime;
      } else {
        const parsedEnd = parseTimestamp(this.endInput?.value ?? '');
        if (parsedEnd === null) {
          return { input: null, error: 'Enter a valid end timestamp (e.g. 2:10 or 130).' };
        }
        endTime = parsedEnd;
      }
    }

    const candidate: SponsorSegmentSubmission = {
      segment: [startTime, endTime],
      category,
      actionType,
    };

    const validationError = validateSubmissionInput(candidate, duration);
    if (validationError) {
      return { input: null, error: validationError };
    }

    return { input: candidate, error: null };
  }

  private buildDrawer(): HTMLDivElement {
    const dot = createEl('span', { className: 'ytpp-sb-heading-dot' }, [], this.doc);
    const title = createEl(
      'h3',
      { className: 'ytpp-sb-heading' },
      [dot, 'Submit SponsorBlock Segment'],
      this.doc,
    );
    const closeIcon = createSvgIcon('0 0 24 24', ['M18 6 6 18', 'M6 6l12 12'], 15, this.doc);
    const closeBtn = createEl(
      'button',
      {
        className: 'ytpp-sb-close',
        type: 'button',
        ariaLabel: 'Close segment submitter',
        dataset: { action: 'close' },
      },
      [closeIcon],
      this.doc,
    );
    closeBtn.addEventListener('click', () => {
      this.close();
      this.options.onClose?.();
    });

    const header = createEl('div', { className: 'ytpp-sb-header' }, [title, closeBtn], this.doc);

    const startInput = createEl(
      'input',
      {
        className: 'ytpp-sb-input',
        type: 'text',
        attrs: { placeholder: '0:00.00', 'aria-label': 'Start time' },
        dataset: { field: 'start' },
      },
      [],
      this.doc,
    );
    startInput.value = formatTimestamp(this.options.getCurrentTime(), true);

    const setStartBtn = createEl(
      'button',
      {
        className: 'ytpp-sb-btn',
        type: 'button',
        text: 'Now',
        title: 'Set Start to current playback time',
        dataset: { action: 'set-start' },
      },
      [],
      this.doc,
    );
    setStartBtn.addEventListener('click', () => {
      startInput.value = formatTimestamp(this.options.getCurrentTime(), true);
      this.clearStatus();
    });

    const startField = createEl(
      'div',
      { className: 'ytpp-sb-field' },
      [
        createEl('label', { className: 'ytpp-sb-label', text: 'Start Time' }, [], this.doc),
        createEl('div', { className: 'ytpp-sb-input-group' }, [startInput, setStartBtn], this.doc),
      ],
      this.doc,
    );

    const endInput = createEl(
      'input',
      {
        className: 'ytpp-sb-input',
        type: 'text',
        attrs: { placeholder: '0:00.00', 'aria-label': 'End time' },
        dataset: { field: 'end' },
      },
      [],
      this.doc,
    );

    const setEndBtn = createEl(
      'button',
      {
        className: 'ytpp-sb-btn',
        type: 'button',
        text: 'Now',
        title: 'Set End to current playback time',
        dataset: { action: 'set-end' },
      },
      [],
      this.doc,
    );
    setEndBtn.addEventListener('click', () => {
      endInput.value = formatTimestamp(this.options.getCurrentTime(), true);
      this.clearStatus();
    });

    const endField = createEl(
      'div',
      { className: 'ytpp-sb-field' },
      [
        createEl('label', { className: 'ytpp-sb-label', text: 'End Time' }, [], this.doc),
        createEl('div', { className: 'ytpp-sb-input-group' }, [endInput, setEndBtn], this.doc),
      ],
      this.doc,
    );

    const timeRow = createEl('div', { className: 'ytpp-sb-row' }, [startField, endField], this.doc);

    const categorySelect = createEl(
      'select',
      {
        className: 'ytpp-sb-select',
        ariaLabel: 'Category',
        dataset: { field: 'category' },
      },
      [],
      this.doc,
    );
    for (const meta of CATEGORY_LIST) {
      const opt = createEl('option', { text: meta.name, attrs: { value: meta.id } }, [], this.doc);
      categorySelect.appendChild(opt);
    }

    const categoryDesc = createEl('div', { className: 'ytpp-sb-desc' }, [], this.doc);

    const categoryField = createEl(
      'div',
      { className: 'ytpp-sb-field' },
      [
        createEl('label', { className: 'ytpp-sb-label', text: 'Category' }, [], this.doc),
        categorySelect,
        categoryDesc,
      ],
      this.doc,
    );

    const actionSelect = createEl(
      'select',
      {
        className: 'ytpp-sb-select',
        ariaLabel: 'Action Type',
        dataset: { field: 'actionType' },
      },
      [],
      this.doc,
    );
    for (const action of SUBMITTABLE_ACTIONS) {
      const opt = createEl(
        'option',
        { text: action.label, attrs: { value: action.id } },
        [],
        this.doc,
      );
      actionSelect.appendChild(opt);
    }

    const actionField = createEl(
      'div',
      { className: 'ytpp-sb-field' },
      [
        createEl('label', { className: 'ytpp-sb-label', text: 'Action Type' }, [], this.doc),
        actionSelect,
      ],
      this.doc,
    );

    categorySelect.addEventListener('change', () => {
      this.syncCategoryDescription();
      this.syncSupportedActionsForCategory();
    });
    actionSelect.addEventListener('change', () => {
      this.syncActionUI();
    });

    const statusEl = createEl(
      'div',
      { className: 'ytpp-sb-status', attrs: { role: 'status', 'aria-live': 'polite' } },
      [],
      this.doc,
    );

    const previewBtn = createEl(
      'button',
      {
        className: 'ytpp-sb-btn',
        type: 'button',
        text: 'Preview Skip',
        dataset: { action: 'preview' },
      },
      [],
      this.doc,
    );
    previewBtn.addEventListener('click', () => this.handlePreview());

    const submitBtn = createEl(
      'button',
      {
        className: 'ytpp-sb-btn ytpp-sb-btn--primary',
        type: 'button',
        text: 'Submit to SponsorBlock',
        dataset: { action: 'submit' },
      },
      [],
      this.doc,
    );
    submitBtn.addEventListener('click', () => {
      void this.handleSubmit();
    });

    const footer = createEl(
      'div',
      { className: 'ytpp-sb-footer' },
      [previewBtn, submitBtn],
      this.doc,
    );

    this.startInput = startInput;
    this.endInput = endInput;
    this.endFieldEl = endField;
    this.timeRowEl = timeRow;
    this.categorySelect = categorySelect;
    this.actionSelect = actionSelect;
    this.categoryDescEl = categoryDesc;
    this.statusEl = statusEl;
    this.previewBtn = previewBtn;
    this.submitBtn = submitBtn;

    this.syncCategoryDescription();
    this.syncSupportedActionsForCategory();

    return createEl(
      'div',
      {
        className: 'ytpp-sb-drawer',
        attrs: { role: 'dialog', 'aria-label': 'Submit SponsorBlock Segment' },
      },
      [header, timeRow, categoryField, actionField, statusEl, footer],
      this.doc,
    );
  }

  private syncCategoryDescription(): void {
    if (!this.categorySelect || !this.categoryDescEl) return;
    const meta = getCategoryMetadata(this.categorySelect.value as SponsorCategory);
    this.categoryDescEl.textContent = meta.description;
  }

  private syncSupportedActionsForCategory(): void {
    if (!this.categorySelect || !this.actionSelect) return;
    const meta = getCategoryMetadata(this.categorySelect.value as SponsorCategory);
    const prevValue = this.actionSelect.value as SponsorActionType;

    clearChildren(this.actionSelect);
    for (const action of SUBMITTABLE_ACTIONS) {
      if (meta.supportedActions.includes(action.id)) {
        const opt = createEl(
          'option',
          { text: action.label, attrs: { value: action.id } },
          [],
          this.doc,
        );
        this.actionSelect.appendChild(opt);
      }
    }

    const firstSupported = meta.supportedActions[0];
    if (meta.supportedActions.includes(prevValue)) {
      this.actionSelect.value = prevValue;
    } else if (firstSupported) {
      this.actionSelect.value = firstSupported;
    }

    this.syncActionUI();
  }

  private syncActionUI(): void {
    const action = (this.actionSelect?.value ?? 'skip') as SponsorActionType;

    if (this.timeRowEl) {
      this.timeRowEl.classList.toggle('ytpp-sb-hidden', action === 'full');
    }
    if (this.endFieldEl) {
      this.endFieldEl.classList.toggle('ytpp-sb-hidden', action === 'poi' || action === 'full');
    }
    if (this.previewBtn) {
      this.previewBtn.disabled = action === 'full';
      this.previewBtn.textContent = action === 'poi' ? 'Jump to Point' : 'Preview Skip';
    }
  }

  private handlePreview(): void {
    this.stopPreview();
    const { input, error } = this.readFormInput();
    if (error || !input) {
      this.setStatus('error', error ?? 'Invalid segment.');
      return;
    }

    const [startTime, endTime] = input.segment;

    if (input.actionType === 'poi') {
      this.options.seekTo(startTime);
      this.setStatus('info', `Jumped to highlight at ${formatTimestamp(startTime, true)}.`);
      return;
    }

    const leadIn = Math.max(0, startTime - 2);
    this.options.seekTo(leadIn);
    this.setStatus(
      'info',
      `Previewing ${formatTimestamp(startTime)} → ${formatTimestamp(endTime)}...`,
    );

    const startedAt = Date.now();
    this.previewTimer = setInterval(() => {
      const nowTime = this.options.getCurrentTime();
      if (nowTime >= startTime && nowTime < endTime) {
        this.options.seekTo(endTime);
        this.stopPreview();
      } else if (Date.now() - startedAt > 12000) {
        this.stopPreview();
      }
    }, 80);
  }

  private stopPreview(): void {
    if (this.previewTimer !== null) {
      clearInterval(this.previewTimer);
      this.previewTimer = null;
    }
  }

  private async handleSubmit(): Promise<void> {
    if (this.isSubmitting) return;

    const { input, error } = this.readFormInput();
    if (error || !input) {
      this.setStatus('error', error ?? 'Invalid segment.');
      return;
    }

    this.isSubmitting = true;
    if (this.submitBtn) {
      this.submitBtn.disabled = true;
      this.submitBtn.textContent = 'Submitting...';
    }
    this.setStatus('info', 'Submitting segment to SponsorBlock...');

    try {
      const result = await this.options.onSubmit(input);
      if (result.ok) {
        this.setStatus('success', 'Segment submitted to SponsorBlock! Thank you.');
      } else {
        this.setStatus('error', result.error);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Submission failed.';
      this.setStatus('error', msg);
    } finally {
      this.isSubmitting = false;
      if (this.submitBtn) {
        this.submitBtn.disabled = false;
        this.submitBtn.textContent = 'Submit to SponsorBlock';
      }
    }
  }

  private setStatus(kind: 'error' | 'success' | 'info', message: string): void {
    if (!this.statusEl) return;
    this.statusEl.className = `ytpp-sb-status ytpp-sb-status--${kind}`;
    this.statusEl.textContent = message;
  }

  private clearStatus(): void {
    if (!this.statusEl) return;
    this.statusEl.className = 'ytpp-sb-status';
    this.statusEl.textContent = '';
  }
}
