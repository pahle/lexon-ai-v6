// Renders and validates the parameterized Word add-in manifest (F19 Task 2).
// Template values live in source only as {{VARIABLES}}; environment values
// enter at deployment. Validation fails closed on unresolved placeholders,
// non-HTTPS substitution URLs, duplicate resource IDs, missing icon assets,
// and wildcard AppDomains.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

/** Substitutes every {{VARIABLE}} in the template; missing variables throw. */
export function renderManifest(template, values) {
  return template.replaceAll(/\{\{([A-Z0-9_]+)\}\}/g, (_match, name) => {
    const value = values[name];
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(`Missing manifest substitution value for ${name}`);
    }
    return value;
  });
}

const REQUIRED_SNIPPETS = [
  ['stable GUID', /<Id>[0-9a-fA-F-]{36}<\/Id>/],
  ['version', /<Version>\d+\.\d+\.\d+\.\d+<\/Version>/],
  ['provider', /<ProviderName>Lexon<\/ProviderName>/],
  ['default locale', /<DefaultLocale>en-US<\/DefaultLocale>/],
  ['display name', /<DisplayName\s/],
  ['description', /<Description\s/],
  ['icon URL', /<IconUrl\s/],
  ['high-resolution icon URL', /<HighResolutionIconUrl\s/],
  ['support URL', /<SupportUrl\s/],
  ['Document host', /<Host Name="Document"/],
  [
    'ReadWriteDocument permission',
    /<Permissions>ReadWriteDocument<\/Permissions>/,
  ],
  ['ShowTaskpane action', /xsi:type="ShowTaskpane"/],
];

/**
 * Validates a rendered manifest string. `packageRoot` is the word-add-in
 * directory used to check that referenced icon assets exist. Returns
 * { errors: string[] } — empty means valid.
 */
export function validateManifest(rendered, packageRoot) {
  const errors = [];
  const wellformed = XMLValidator.validate(rendered);
  if (wellformed !== true) {
    errors.push(`manifest is not well-formed XML: ${wellformed.err.msg}`);
    return { errors };
  }
  if (/\{\{[^}]*\}\}/.test(rendered)) {
    errors.push('manifest contains unresolved template variables');
  }
  for (const [label, pattern] of REQUIRED_SNIPPETS) {
    if (!pattern.test(rendered))
      errors.push(`missing required element: ${label}`);
  }
  // Every outbound URL attribute value must be exact HTTPS.
  for (const match of rendered.matchAll(/DefaultValue="([^"]+)"/g)) {
    const value = match[1];
    if (!value.startsWith('https://') && /^[a-z]+:\/\//i.test(value)) {
      errors.push(`non-HTTPS URL in manifest: ${value}`);
    }
    if (/^https?:\/\//i.test(value) && !value.startsWith('https://')) {
      errors.push(`non-HTTPS URL in manifest: ${value}`);
    }
  }
  for (const match of rendered.matchAll(
    /(?:IconUrl|SupportUrl|SourceLocation|bt:Image|bt:Url)[^>]*DefaultValue="(http[^"]+)"/g,
  )) {
    if (!match[1].startsWith('https://')) {
      errors.push(`non-HTTPS resource URL: ${match[1]}`);
    }
  }
  // Duplicate resource IDs.
  const ids = [...rendered.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const seen = new Set();
  for (const id of ids) {
    if (seen.has(id)) errors.push(`duplicate id in manifest: ${id}`);
    seen.add(id);
  }
  // Referenced icon assets must exist beside the manifest.
  const parser = new XMLParser({ ignoreAttributes: false });
  const parsed = parser.parse(rendered);
  void parsed;
  const iconPaths = new Set();
  for (const match of rendered.matchAll(
    /DefaultValue="(https:\/\/[^"]*\/(icon-[^"/]+\.png))"/g,
  )) {
    iconPaths.add(match[2]);
  }
  for (const match of rendered.matchAll(/\/((?:icon-)[^"/]+\.png)"/g)) {
    iconPaths.add(match[1]);
  }
  for (const icon of iconPaths) {
    if (!existsSync(join(packageRoot, 'public', icon))) {
      errors.push(`missing icon resource: ${icon}`);
    }
  }
  // AppDomains: v1 ships none; any entry must be an exact first-party HTTPS
  // origin — wildcards are always rejected.
  const appDomains = [
    ...rendered.matchAll(/<AppDomain>([^<]+)<\/AppDomain>/g),
  ].map((m) => m[1].trim());
  for (const domain of appDomains) {
    if (domain.includes('*')) {
      errors.push(`wildcard AppDomain is forbidden: ${domain}`);
    } else if (!domain.startsWith('https://')) {
      errors.push(`AppDomain must be an exact HTTPS origin: ${domain}`);
    }
  }
  return { errors };
}

// CLI: node render-manifest.mjs --set NAME=value ... [--out path]
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const values = {};
  let out = null;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--set') {
      const [name, ...rest] = args[index + 1].split('=');
      values[name] = rest.join('=');
      index += 1;
    } else if (args[index] === '--out') {
      out = args[index + 1];
      index += 1;
    }
  }
  const packageRoot = join(import.meta.dirname, '..');
  const template = readFileSync(
    join(packageRoot, 'public/manifest.xml'),
    'utf8',
  );
  const rendered = renderManifest(template, values);
  const { errors } = validateManifest(rendered, packageRoot);
  if (errors.length > 0) {
    console.error('Manifest validation failed:');
    for (const error of errors) console.error(` - ${error}`);
    process.exit(1);
  }
  if (out) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(out, rendered);
    console.log(`Rendered manifest to ${out}`);
  } else {
    process.stdout.write(rendered);
  }
}
