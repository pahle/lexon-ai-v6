import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  renderManifest,
  validateManifest,
} from '../scripts/render-manifest.mjs';

const root = join(import.meta.dirname, '..');
const template = readFileSync(join(root, 'public/manifest.xml'), 'utf8');
const validEnv = {
  LEXON_ADDIN_ORIGIN: 'https://addin.lexon.example',
  LEXON_APP_ORIGIN: 'https://app.lexon.example',
};

describe('Word manifest template rendering', () => {
  it('renders a well-formed XML manifest for valid HTTPS substitutions', () => {
    const rendered = renderManifest(template, validEnv);
    const result = validateManifest(rendered, root);
    expect(result.errors).toEqual([]);
  });

  it('rejects unresolved template variables', () => {
    const rendered = renderManifest(template, {
      ...validEnv,
      LEXON_APP_ORIGIN: '{{LEXON_APP_ORIGIN}}',
    });
    expect(validateManifest(rendered, root).errors.join()).toMatch(
      /unresolved/i,
    );
  });

  it('rejects non-HTTPS substitution origins', () => {
    const rendered = renderManifest(template, {
      ...validEnv,
      LEXON_ADDIN_ORIGIN: 'http://addin.lexon.example',
    });
    expect(validateManifest(rendered, root).errors.join()).toMatch(/https/i);
  });

  it('fails closed when a template variable is missing', () => {
    expect(() => renderManifest(template, {})).toThrow(/LEXON_ADDIN_ORIGIN/);
  });

  it('rejects duplicate resource IDs', () => {
    const rendered = renderManifest(template, validEnv).replace(
      '<bt:Url id="Lexon.Taskpane.Url"',
      '<bt:Url id="Lexon.Taskpane.Url"',
    );
    const duplicated = rendered.replace(
      '</bt:Urls>',
      '<bt:Url id="Lexon.Taskpane.Url" DefaultValue="https://addin.lexon.example/x.html" /></bt:Urls>',
    );
    expect(validateManifest(duplicated, root).errors.join()).toMatch(
      /duplicate/i,
    );
  });

  it('rejects manifests referencing missing icon resources', () => {
    const rendered = renderManifest(template, validEnv).replace(
      '/icon-16.png',
      '/icon-absent.png',
    );
    expect(validateManifest(rendered, root).errors.join()).toMatch(
      /icon-absent/,
    );
  });

  it('ships no AppDomains entries in v1', () => {
    const rendered = renderManifest(template, validEnv);
    expect(rendered).not.toMatch(/<AppDomains>/);
    expect(validateManifest(rendered, root).errors).toEqual([]);
  });

  it('rejects AppDomains wildcards when any AppDomain appears', () => {
    const rendered = renderManifest(template, validEnv).replace(
      '</DefaultSettings>',
      '</DefaultSettings><AppDomains><AppDomain>https://*.example.com</AppDomain></AppDomains>',
    );
    expect(validateManifest(rendered, root).errors.join()).toMatch(/wildcard/i);
  });

  it('keeps the stable add-in GUID, version, provider, locale, host, permission, and ShowTaskpane action', () => {
    const rendered = renderManifest(template, validEnv);
    for (const required of [
      '<Id>7d2b5ff6-c67f-4f08-910f-7df514f19001</Id>',
      '<Version>0.1.0.0</Version>',
      '<ProviderName>Lexon</ProviderName>',
      '<DefaultLocale>en-US</DefaultLocale>',
      '<Host Name="Document"',
      '<Permissions>ReadWriteDocument</Permissions>',
      'xsi:type="ShowTaskpane"',
      '<SupportUrl',
      '<DisplayName',
      '<Description',
    ]) {
      expect(rendered).toContain(required);
    }
  });

  it('serves the task pane and initial dialog from the exact add-in origin', () => {
    const rendered = renderManifest(template, validEnv);
    expect(rendered).toContain(
      'DefaultValue="https://addin.lexon.example/taskpane.html"',
    );
    expect(rendered).not.toContain('dialog-callback.html#');
    const callback = readFileSync(
      join(root, 'public/dialog-callback.html'),
      'utf8',
    );
    // The callback shell is a pure redirect — it must not carry the Office
    // API surface it never uses.
    expect(callback).not.toContain('office.js');
  });
});
