import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { UITheme } from '@shared/types';
import { IconMonitor, IconMoon, IconSun, IconX } from './Icons';

export interface ToggleSwitchProps {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  tone?: 'accent' | 'emerald' | 'indigo';
  compact?: boolean;
}

export function ToggleSwitch({
  id,
  label,
  description,
  checked,
  onChange,
  disabled = false,
  tone = 'accent',
  compact = false,
}: ToggleSwitchProps): JSX.Element {
  const toneClass =
    tone === 'emerald'
      ? 'ytpp-switch-emerald'
      : tone === 'indigo'
        ? 'ytpp-switch-indigo'
        : '';

  if (compact) {
    return (
      <label class={`ytpp-switch ${toneClass}`} htmlFor={id} title={label}>
        <input
          id={id}
          type="checkbox"
          role="switch"
          aria-checked={checked}
          aria-label={label}
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange((e.currentTarget as HTMLInputElement).checked)}
        />
        <span class="ytpp-switch-track">
          <span class="ytpp-switch-thumb" />
        </span>
      </label>
    );
  }

  return (
    <div class="ytpp-toggle-row">
      <div class="ytpp-toggle-meta">
        <label class="ytpp-toggle-label" htmlFor={id}>
          {label}
        </label>
        {description ? <span class="ytpp-toggle-desc">{description}</span> : null}
      </div>
      <label class={`ytpp-switch ${toneClass}`} htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          role="switch"
          aria-checked={checked}
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange((e.currentTarget as HTMLInputElement).checked)}
        />
        <span class="ytpp-switch-track">
          <span class="ytpp-switch-thumb" />
        </span>
      </label>
    </div>
  );
}

export interface ThemeSwitcherProps {
  theme: UITheme;
  onChange: (theme: UITheme) => void;
}

export function ThemeSwitcher({ theme, onChange }: ThemeSwitcherProps): JSX.Element {
  return (
    <div class="ytpp-segmented" role="group" aria-label="Color theme">
      <button
        type="button"
        class="ytpp-seg-btn"
        aria-pressed={theme === 'system'}
        onClick={() => onChange('system')}
        title="Follow system theme"
      >
        <IconMonitor size={13} />
        <span>System</span>
      </button>
      <button
        type="button"
        class="ytpp-seg-btn"
        aria-pressed={theme === 'dark'}
        onClick={() => onChange('dark')}
        title="Dark theme"
      >
        <IconMoon size={13} />
        <span>Dark</span>
      </button>
      <button
        type="button"
        class="ytpp-seg-btn"
        aria-pressed={theme === 'light'}
        onClick={() => onChange('light')}
        title="Light theme"
      >
        <IconSun size={13} />
        <span>Light</span>
      </button>
    </div>
  );
}

export interface ToastMessage {
  kind: 'info' | 'success' | 'error';
  text: string;
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: ToastMessage | null;
  onDismiss: () => void;
}): JSX.Element | null {
  if (!toast) return null;
  const cls =
    toast.kind === 'success'
      ? 'ytpp-toast ytpp-toast-success'
      : toast.kind === 'error'
        ? 'ytpp-toast ytpp-toast-error'
        : 'ytpp-toast';
  return (
    <div class={cls} role="status" aria-live="polite">
      <span>{toast.text}</span>
      <button
        type="button"
        class="ytpp-btn ytpp-btn-ghost ytpp-btn-icon-sm"
        aria-label="Dismiss notification"
        onClick={onDismiss}
      >
        <IconX size={13} />
      </button>
    </div>
  );
}

export interface ConfirmButtonProps {
  label: string;
  confirmLabel?: string;
  onConfirm: () => void | Promise<void>;
  className?: string;
  disabled?: boolean;
}

export function ConfirmButton({
  label,
  confirmLabel = 'Confirm?',
  onConfirm,
  className = 'ytpp-btn ytpp-btn-danger ytpp-btn-sm',
  disabled = false,
}: ConfirmButtonProps): JSX.Element {
  const [armed, setArmed] = useState(false);

  if (armed) {
    return (
      <span style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}>
        <button
          type="button"
          class={className}
          disabled={disabled}
          onClick={() => {
            setArmed(false);
            void onConfirm();
          }}
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          class="ytpp-btn ytpp-btn-ghost ytpp-btn-sm"
          onClick={() => setArmed(false)}
        >
          Cancel
        </button>
      </span>
    );
  }

  return (
    <button
      type="button"
      class={className}
      disabled={disabled}
      onClick={() => setArmed(true)}
    >
      {label}
    </button>
  );
}
