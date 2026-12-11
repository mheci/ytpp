import { ELEMENT_CATALOG_BY_ID } from './catalog.js';
import type {
  CustomElementRule,
  ElementControllerSettings,
  ElementCssMode,
  SelectorValidationResult,
} from './types.js';

const MAX_SELECTOR_LENGTH = 500;
const MAX_DECLARATION_LENGTH = 500;

/**
 * Dangerous patterns strictly forbidden anywhere in a custom CSS selector
 * to prevent CSS rule breakout, external resource exfiltration, and HTML/script injection.
 */
const FORBIDDEN_SELECTOR_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  { pattern: /[\u0000-\u001f\u007f]/, reason: 'Selector contains control characters or newlines.' },
  { pattern: /[{}]/, reason: 'Selector cannot contain curly braces ({ or }).' },
  { pattern: /;/, reason: 'Selector cannot contain semicolons (;).' },
  { pattern: /\/\*|\*\//, reason: 'Selector cannot contain CSS comments (/* or */).' },
  { pattern: /\\/, reason: 'Selector cannot contain backslash escape sequences.' },
  { pattern: /<\s*\/?\s*style/i, reason: 'Selector cannot contain </style> tags.' },
  { pattern: /</, reason: 'Selector cannot contain "<" characters.' },
  { pattern: /@import\b/i, reason: 'Selector cannot contain @import.' },
  {
    pattern:
      /@(?:charset|namespace|media|supports|font-face|keyframes|layer|page|property|container|scope|document)\b/i,
    reason: 'Selector cannot contain CSS at-rules.',
  },
  { pattern: /\burl\s*\(/i, reason: 'Selector cannot contain url().' },
  { pattern: /\b(?:-webkit-)?image-set\s*\(/i, reason: 'Selector cannot contain image-set().' },
  { pattern: /\bexpression\s*\(/i, reason: 'Selector cannot contain expression().' },
  { pattern: /\bjavascript\s*:/i, reason: 'Selector cannot contain javascript:.' },
  { pattern: /\bvbscript\s*:/i, reason: 'Selector cannot contain vbscript:.' },
  { pattern: /\bdata\s*:/i, reason: 'Selector cannot contain data: URLs.' },
  { pattern: /\bbehavior\s*:/i, reason: 'Selector cannot contain behavior:.' },
  { pattern: /-moz-binding/i, reason: 'Selector cannot contain -moz-binding.' },
];

const MODE_DECLARATIONS: Readonly<Record<Exclude<ElementCssMode, 'custom'>, string>> = {
  hide: 'display: none !important;',
  blur: 'filter: blur(14px) !important; transition: filter 0.2s ease !important;',
  dim: 'opacity: 0.25 !important; transition: opacity 0.15s ease !important;',
};

function splitSelectorListOutsideDelimiters(selector: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i]!;
    if (inSingle) {
      current += ch;
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      current += ch;
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth -= 1;
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth -= 1;

    if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

/**
 * Checks structural balance of quotes, brackets, parentheses, and ensures no `@` appears
 * outside of quoted attribute strings (allowing e.g. `a[href*="/@handle"]` while blocking `@foo`).
 */
function checkSelectorStructure(selector: string): string | null {
  let inSingle = false;
  let inDouble = false;
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth < 0) return 'Unbalanced closing parenthesis ")".';
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      bracketDepth -= 1;
      if (bracketDepth < 0) return 'Unbalanced closing bracket "]".';
    } else if (ch === '@') {
      return 'Selector cannot contain "@" outside quoted attribute values.';
    }
  }

  if (inSingle || inDouble) return 'Unclosed string quote in selector.';
  if (parenDepth !== 0) return 'Unclosed parenthesis "(" in selector.';
  if (bracketDepth !== 0) return 'Unclosed attribute bracket "[" in selector.';

  const segments = splitSelectorListOutsideDelimiters(selector);
  for (const segment of segments) {
    const trimmed = segment.trim();
    if (!trimmed) return 'Selector contains an empty comma-separated clause.';
    if (/^[>+~]|[>+~]$/.test(trimmed)) return 'Selector has a dangling combinator.';

    // Inspect selector syntax outside quotes, attribute brackets, and functional pseudo parens
    const bare = stripQuotedAndBracketedContent(trimmed);
    if (/\.\.|##|\.#|#\.|\.(?:\s|$|[>+~])|#(?:\s|$|[>+~])/.test(bare)) {
      return 'Selector contains an empty class or ID identifier.';
    }
    if (/(?:^|[\s>+~])(?:\d|\.\d|#\d)/.test(bare)) {
      return 'Selector identifier cannot start with a digit.';
    }
  }

  return null;
}

function stripQuotedAndBracketedContent(selector: string): string {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i]!;
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
      out += '[]';
      continue;
    }
    if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      out += '()';
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (bracketDepth === 0 && parenDepth === 0) {
      out += ch;
    }
  }
  return out;
}

let cssSupportsSelectorAvailable: boolean | null = null;

function supportsCssSelectorQuery(): boolean {
  if (cssSupportsSelectorAvailable !== null) {
    return cssSupportsSelectorAvailable;
  }
  try {
    cssSupportsSelectorAvailable =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('selector(div)');
  } catch {
    cssSupportsSelectorAvailable = false;
  }
  return cssSupportsSelectorAvailable;
}

/**
 * Validates a CSS selector against the browser's CSS parser via `CSS.supports('selector(...)')`
 * or `document.createDocumentFragment().querySelector(...)`.
 */
function checkBrowserSelectorSyntax(selector: string): boolean {
  if (supportsCssSelectorQuery()) {
    try {
      return CSS.supports(`selector(${selector})`);
    } catch {
      return false;
    }
  }

  if (typeof document !== 'undefined' && typeof document.createDocumentFragment === 'function') {
    try {
      const fragment = document.createDocumentFragment();
      fragment.querySelector(selector);
      return true;
    } catch {
      return false;
    }
  }

  return true;
}

/**
 * Strictly validates and sanitizes a user-provided CSS selector.
 * Rejects CSS injection vectors, rule breakouts, data exfiltration (`url()`, `@import`),
 * HTML tag breakouts (`</style>`), and invalid CSS selector syntax.
 */
export function validateCustomSelector(rawSelector: string): SelectorValidationResult {
  if (typeof rawSelector !== 'string') {
    return { valid: false, sanitized: '', reason: 'Selector must be a string.' };
  }

  const trimmed = rawSelector.trim();
  if (!trimmed) {
    return { valid: false, sanitized: '', reason: 'Selector cannot be empty.' };
  }

  if (trimmed.length > MAX_SELECTOR_LENGTH) {
    return {
      valid: false,
      sanitized: '',
      reason: `Selector exceeds maximum length of ${MAX_SELECTOR_LENGTH} characters.`,
    };
  }

  for (const { pattern, reason } of FORBIDDEN_SELECTOR_PATTERNS) {
    if (pattern.test(trimmed)) {
      return { valid: false, sanitized: '', reason };
    }
  }

  const structureError = checkSelectorStructure(trimmed);
  if (structureError) {
    return { valid: false, sanitized: '', reason: structureError };
  }

  if (!checkBrowserSelectorSyntax(trimmed)) {
    return { valid: false, sanitized: '', reason: 'Invalid CSS selector syntax.' };
  }

  return { valid: true, sanitized: trimmed };
}

/**
 * Validates a custom CSS declaration block (for catalog custom-mode rules).
 * Only allows safe visual property declarations without external resource URLs or breakouts.
 */
export function validateCustomDeclaration(rawDeclaration: string): SelectorValidationResult {
  if (typeof rawDeclaration !== 'string') {
    return { valid: false, sanitized: '', reason: 'Declaration must be a string.' };
  }
  const trimmed = rawDeclaration.trim();
  if (!trimmed) {
    return { valid: false, sanitized: '', reason: 'Declaration cannot be empty.' };
  }
  if (trimmed.length > MAX_DECLARATION_LENGTH) {
    return {
      valid: false,
      sanitized: '',
      reason: `Declaration exceeds maximum length of ${MAX_DECLARATION_LENGTH} characters.`,
    };
  }

  const forbidden: readonly RegExp[] = [
    /[\u0000-\u001f\u007f]/,
    /[{}]/,
    /\\/,
    /</,
    /@import\b/i,
    /\burl\s*\(/i,
    /\b(?:-webkit-)?image-set\s*\(/i,
    /\bexpression\s*\(/i,
    /\bjavascript\s*:/i,
    /\bvbscript\s*:/i,
    /\bdata\s*:/i,
    /\bbehavior\s*:/i,
    /-moz-binding/i,
  ];

  for (const rx of forbidden) {
    if (rx.test(trimmed)) {
      return { valid: false, sanitized: '', reason: 'Declaration contains forbidden CSS token.' };
    }
  }

  const entries = trimmed
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
  if (entries.length === 0) {
    return { valid: false, sanitized: '', reason: 'Declaration has no valid CSS properties.' };
  }
  for (const entry of entries) {
    if (!/^[a-zA-Z_-][a-zA-Z0-9_-]*\s*:\s*[^:]+$/.test(entry)) {
      return { valid: false, sanitized: '', reason: `Invalid CSS property syntax: "${entry}".` };
    }
  }

  const normalized = entries.map((entry) => `${entry};`).join(' ');
  return { valid: true, sanitized: normalized };
}

function getDeclarationForMode(mode: ElementCssMode, customDeclaration?: string): string | null {
  if (mode === 'custom') {
    if (!customDeclaration) {
      return MODE_DECLARATIONS.hide;
    }
    const checked = validateCustomDeclaration(customDeclaration);
    return checked.valid ? checked.sanitized : null;
  }
  return MODE_DECLARATIONS[mode];
}

function compileHomeGridColumnsCss(columns: number): string {
  const safeCols = Math.min(8, Math.max(2, Math.trunc(columns)));
  return [
    'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer {',
    `  --ytd-rich-grid-items-per-row: ${safeCols} !important;`,
    `  --ytd-rich-grid-posts-per-row: ${safeCols} !important;`,
    '}',
    'ytd-browse[page-subtype="home"] ytd-rich-grid-row,',
    'ytd-browse[page-subtype="home"] ytd-rich-grid-row #contents.ytd-rich-grid-row {',
    '  display: contents !important;',
    '}',
    'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer #contents.ytd-rich-grid-renderer {',
    '  display: flex !important;',
    '  flex-wrap: wrap !important;',
    '}',
    'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer ytd-rich-item-renderer:not([is-in-first-column="false"][rendered-from-rich-grid="false"]) {',
    `  width: calc(100% / ${safeCols} - var(--ytd-rich-grid-item-margin, 16px) - 0.01px) !important;`,
    '  margin-left: calc(var(--ytd-rich-grid-item-margin, 16px) / 2) !important;',
    '  margin-right: calc(var(--ytd-rich-grid-item-margin, 16px) / 2) !important;',
    '}',
  ].join('\n');
}

/**
 * Compiles all enabled built-in element rules, sanitized custom rules, and optional
 * Home grid column override into a single minimal, ultra-fast CSS stylesheet string.
 *
 * Returns an empty string when `settings.enabled` is false (temporary master disable).
 */
export function compileElementCss(settings: ElementControllerSettings): string {
  if (!settings.enabled) {
    return '';
  }

  const hideSelectors: string[] = [];
  const blurSelectors: string[] = [];
  const dimSelectors: string[] = [];
  const customBlocks: string[] = [];

  // 1. Compile enabled built-in catalog rules
  const seenRuleIds = new Set<string>();
  for (const ruleId of settings.enabledRuleIds) {
    if (seenRuleIds.has(ruleId)) continue;
    seenRuleIds.add(ruleId);

    const rule = ELEMENT_CATALOG_BY_ID.get(ruleId);
    if (!rule) continue;

    if (rule.cssMode === 'hide') {
      hideSelectors.push(...rule.selectors);
    } else if (rule.cssMode === 'blur') {
      blurSelectors.push(...rule.selectors);
    } else if (rule.cssMode === 'dim') {
      dimSelectors.push(...rule.selectors);
    } else if (rule.cssMode === 'custom') {
      const decl = getDeclarationForMode('custom', rule.customDeclaration);
      if (decl && rule.selectors.length > 0) {
        customBlocks.push(`${rule.selectors.join(',\n')} {\n  ${decl}\n}`);
      }
    }

    if (rule.companionRules) {
      for (const companion of rule.companionRules) {
        if (companion.selectors.length > 0 && companion.declaration.trim()) {
          customBlocks.push(
            `${companion.selectors.join(',\n')} {\n  ${companion.declaration.trim()}\n}`,
          );
        }
      }
    }
  }

  // 2. Compile enabled user custom rules (always re-validated for defense in depth)
  for (const customRule of settings.customRules) {
    if (!customRule.enabled) continue;
    const validation = validateCustomSelector(customRule.selector);
    if (!validation.valid) continue;

    const mode = customRule.cssMode ?? 'hide';
    if (mode === 'hide') {
      hideSelectors.push(validation.sanitized);
    } else if (mode === 'blur') {
      blurSelectors.push(validation.sanitized);
    } else if (mode === 'dim') {
      dimSelectors.push(validation.sanitized);
    }
  }

  // 3. Deduplicate and emit compact grouped CSS blocks
  const sections: string[] = [];

  const uniqueHide = Array.from(new Set(hideSelectors));
  if (uniqueHide.length > 0) {
    sections.push(`${uniqueHide.join(',\n')} {\n  ${MODE_DECLARATIONS.hide}\n}`);
  }

  const uniqueBlur = Array.from(new Set(blurSelectors));
  if (uniqueBlur.length > 0) {
    sections.push(`${uniqueBlur.join(',\n')} {\n  ${MODE_DECLARATIONS.blur}\n}`);
  }

  const uniqueDim = Array.from(new Set(dimSelectors));
  if (uniqueDim.length > 0) {
    sections.push(`${uniqueDim.join(',\n')} {\n  ${MODE_DECLARATIONS.dim}\n}`);
  }

  if (customBlocks.length > 0) {
    sections.push(customBlocks.join('\n\n'));
  }

  if (
    typeof settings.homeGridColumns === 'number' &&
    Number.isFinite(settings.homeGridColumns) &&
    settings.homeGridColumns >= 2 &&
    settings.homeGridColumns <= 8
  ) {
    sections.push(compileHomeGridColumnsCss(settings.homeGridColumns));
  }

  return sections.join('\n\n');
}

/**
 * Helper to create a validated CustomElementRule object compatible with `@shared/types`.
 */
export function createCustomElementRule(
  selector: string,
  label?: string,
  options?: {
    cssMode?: 'hide' | 'blur' | 'dim';
    id?: string;
  },
): { ok: true; rule: CustomElementRule } | { ok: false; reason: string } {
  const validation = validateCustomSelector(selector);
  if (!validation.valid) {
    return { ok: false, reason: validation.reason ?? 'Invalid CSS selector.' };
  }

  const id =
    options?.id ??
    `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  const cleanLabel = (label ?? '').trim() || validation.sanitized.slice(0, 60);

  return {
    ok: true,
    rule: {
      id,
      label: cleanLabel,
      selector: validation.sanitized,
      enabled: true,
      cssMode: options?.cssMode ?? 'hide',
      createdAt: Date.now(),
    },
  };
}
