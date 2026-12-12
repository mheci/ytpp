import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const UI_DIR = resolve(process.cwd(), 'src/ui');

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe('UI MV3 CSP & Security Audit', () => {
  const files = walkFiles(UI_DIR);

  it('scans all src/ui files and finds Nothing (YT)-branded popup.html and options.html', () => {
    expect(files.length).toBeGreaterThan(10);
    const popupHtml = files.find((f) => f.endsWith('popup.html'));
    const optionsHtml = files.find((f) => f.endsWith('options.html'));
    expect(popupHtml).toBeTruthy();
    expect(optionsHtml).toBeTruthy();
    expect(readFileSync(popupHtml!, 'utf8')).toContain('YTPP - Nothing (YT)');
    expect(readFileSync(optionsHtml!, 'utf8')).toContain('YTPP - Nothing (YT) Dashboard');
  });

  it('enforces Nothing (YT) zero-gradient OLED design tokens', () => {
    const tokensCss = files.find((f) => f.endsWith('tokens.css'));
    expect(tokensCss).toBeTruthy();
    const content = readFileSync(tokensCss!, 'utf8');
    expect(content).toContain('--ytpp-bg: #000000');
    expect(content).toContain('--ytpp-accent: #d71921');
    expect(content).not.toContain('linear-gradient');
  });

  it('never uses dangerouslySetInnerHTML, innerHTML, outerHTML, insertAdjacentHTML, eval, or new Function', () => {
    const forbidden: Array<{ name: string; pattern: RegExp }> = [
      { name: 'dangerouslySetInnerHTML', pattern: /\bdangerouslySetInnerHTML\b/ },
      { name: 'innerHTML', pattern: /\.innerHTML\b/ },
      { name: 'outerHTML', pattern: /\.outerHTML\b/ },
      { name: 'insertAdjacentHTML', pattern: /\binsertAdjacentHTML\b/ },
      { name: 'eval(', pattern: /\beval\s*\(/ },
      { name: 'new Function', pattern: /\bnew\s+Function\b/ },
      { name: 'document.write', pattern: /\bdocument\.write\b/ },
    ];

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      for (const check of forbidden) {
        expect(check.pattern.test(content), `${file} contains forbidden ${check.name}`).toBe(false);
      }
    }
  });

  it('contains no inline <script> bodies or external CDN/font links in HTML or CSS', () => {
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      if (file.endsWith('.html')) {
        // Every <script> tag must have a src attribute and empty body
        const scriptMatches = content.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi);
        for (const match of scriptMatches) {
          const attrs = match[1] ?? '';
          const body = (match[2] ?? '').trim();
          expect(attrs, `${file} has script without src`).toMatch(/\bsrc=/i);
          expect(body, `${file} has inline script body`).toBe('');
        }
      }
      if (file.endsWith('.html') || file.endsWith('.css')) {
        expect(content, `${file} references external CDN/font URL`).not.toMatch(
          /https?:\/\/(?:fonts\.googleapis|fonts\.gstatic|cdn\.|unpkg\.com|jsdelivr)/i,
        );
      }
    }
  });
});
