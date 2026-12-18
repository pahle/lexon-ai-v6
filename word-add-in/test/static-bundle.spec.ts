import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const webpackConfig = readFileSync(join(root, 'webpack.config.mjs'), 'utf8');
const taskpaneHtml = readFileSync(join(root, 'public/taskpane.html'), 'utf8');
const dialogHtml = readFileSync(
  join(root, 'public/dialog-callback.html'),
  'utf8',
);
const manifest = readFileSync(join(root, 'public/manifest.xml'), 'utf8');

describe('static Word add-in bundle constraints', () => {
  it('uses a production non-eval Webpack build', () => {
    expect(webpackConfig).toContain("mode: 'production'");
    expect(webpackConfig).toContain('devtool: false');
    expect(webpackConfig).not.toMatch(
      /eval-source-map|cheap-module-eval|devtool:\s*['"]eval/,
    );
  });

  it('ships no inline scripts in the HTML entry points', () => {
    for (const html of [taskpaneHtml, dialogHtml]) {
      const scripts = [...html.matchAll(/<script\b([^>]*)>/g)];
      expect(scripts.length).toBeGreaterThan(0);
      for (const [tag, attributes] of scripts) {
        expect(attributes).toMatch(/\ssrc=/);
        expect(tag).not.toMatch(/>\s*\S/);
      }
    }
    // Office.js is required where Office APIs run — the task pane. The
    // dialog-callback shell is a pure redirect and deliberately keeps the
    // smallest possible surface (spec §4.2).
    expect(taskpaneHtml).toContain(
      'https://appsforoffice.microsoft.com/lib/1/hosted/office.js',
    );
    expect(dialogHtml).not.toContain(
      'https://appsforoffice.microsoft.com/lib/1/hosted/office.js',
    );
  });

  it('has a parameterized Word task-pane manifest with required host, permissions, and ribbon action', () => {
    expect(manifest).toContain('xsi:type="TaskPaneApp"');
    expect(manifest).toContain('<Host Name="Document"');
    expect(manifest).toContain('<Permissions>ReadWriteDocument</Permissions>');
    expect(manifest).toContain('xsi:type="ShowTaskpane"');
    expect(manifest).toContain('{{LEXON_ADDIN_ORIGIN}}/taskpane.html');
    expect(manifest).toContain('{{LEXON_APP_ORIGIN}}');
    expect(manifest).not.toContain('<AppDomains>');
    expect(manifest).not.toContain('<AppDomain>');
  });
});
