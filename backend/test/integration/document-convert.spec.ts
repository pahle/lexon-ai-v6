// F7.1 task 6 — Docker-backed conversion acceptance proof. The upload path
// is real end-to-end (session manifest, presigned PUT, complete-time magic
// verification, version row, outbox); processing then runs against real
// Postgres/S3/clamd with the exact hash-pinned img2pdf toolchain. Stage-order
// proof is instrumentation on version-row UPDATEs, not log scraping.
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { GenericContainer, Wait } from 'testcontainers';
import { randomBytes } from 'node:crypto';
import { test } from '../setup/file-services.js';
import type { FileServices } from '../setup/provided-context.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  revertDocumentAcceptedTypes0066ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import {
  S3Storage,
  EncryptedObjectStorage,
  createOrganizationKeyProvider,
} from '../../src/infrastructure/storage/index.js';
import { readContainerImages } from '../../../scripts/container-images.mjs';
import { readFileSync } from 'node:fs';
import { DocumentProcessor } from '../../src/modules/documents/pipeline/document-processor.js';
import { ClamdClient } from '../../src/modules/documents/pipeline/clamd-client.js';
import {
  convertedPdfObjectKey,
  Img2pdfImageConverter,
} from '../../src/modules/documents/pipeline/convert-stage.js';

const execFileAsync = promisify(execFile);
const password = 'Convert-proof-42!';
const PNG_30 =
  'iVBORw0KGgoAAAANSUhEUgAAAB4AAAAYCAIAAABiC9roAAAAM0lEQVR4nGO8IyLHQBvARCNzGUaNxgCjYY0GRgMEDYwGCBoYDRA0MBogaGA0QNAADQMEANPhAT4/1uiDAAAAAElFTkSuQmCC';
const TIFF_TWO_PAGE =
  'SUkqAAgAAAAKAAABBAABAAAAHgAAAAEBBAABAAAAGAAAAAIBAwADAAAAhgAAAAMBAwABAAAAAQAAAAYBAwABAAAAAgAAABEBBAABAAAAjAAAABUBAwABAAAAAwAAABYBBAABAAAAGAAAABcBBAABAAAAcAgAABwBAwABAAAAAQAAAAgJAAAIAAgACADcFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB4AAAAASUkqAAgAAAAKAAABBAABAAAAHAAAAAEBBAABAAAAFgAAAAIBAwADAAAAhgkAAAMBAwABAAAAAQAAAAYBAwABAAAAAgAAABEBBAABAAAAjAkAABUBAwABAAAAAwAAABYBBAABAAAAFgAAABcBBAABAAAAOAcAABwBAwABAAAAAQAAAAAAAAAIAAgACAAUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwAAAAAAAAAAAAAAAA=';
const JPEG_BYTES =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAGAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDwKiiivzI/0IP/2Q==';

function bytes(base64: string): Uint8Array {
  return new Uint8Array(Buffer.from(base64, 'base64'));
}
function sha256hex(body: Uint8Array) {
  return createHash('sha256').update(body).digest('hex');
}
function checksumBase64(body: Uint8Array) {
  return Buffer.from(sha256hex(body), 'hex').toString('base64');
}
function pngWithDimensions(width: number, height: number): Uint8Array {
  const out = new Uint8Array(33);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  out.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(out.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  out.set([8, 2, 0, 0, 0], 24);
  return out;
}

/** Build or reuse a tiny test venv containing exactly the img2pdf closure the
 * production requirements file pins. This avoids depending on whatever Python
 * happens to exist on the host while keeping every package hash-locked. */
async function ensureExactImg2pdfPython(): Promise<string> {
  const expected = {
    img2pdf: '0.6.3',
    pillow: '13.0.0',
    pikepdf: '10.18.3',
    lxml: '6.2.0',
    packaging: '26.4',
  };
  async function exact(python: string): Promise<boolean> {
    try {
      const probe = await execFileAsync(python, [
        '-c',
        'import json,sys; import img2pdf,PIL,pikepdf,lxml,packaging; print(json.dumps({"img2pdf":img2pdf.__version__,"pillow":PIL.__version__,"pikepdf":pikepdf.__version__,"lxml":lxml.__version__,"packaging":packaging.__version__}))',
      ]);
      const actual = JSON.parse(probe.stdout.trim()) as Record<string, string>;
      return Object.entries(expected).every(
        ([name, version]) => actual[name] === version,
      );
    } catch {
      return false;
    }
  }
  const override = process.env.LEXON_TEST_IMG2PDF_PYTHON;
  if (override) {
    if (!(await exact(override)))
      throw new Error(
        'LEXON_TEST_IMG2PDF_PYTHON is not the exact pinned toolchain',
      );
    return override;
  }
  const production = '/opt/lexon/ocr-venv/bin/python';
  if (existsSync(production) && (await exact(production))) return production;
  const venv = '/tmp/lexon-img2pdf-test-venv';
  const python = `${venv}/bin/python`;
  if (await exact(python)) return python;
  await rm(venv, { recursive: true, force: true });
  const requirements = await readFile(
    new URL('../../ocr-driver/requirements.txt', import.meta.url),
    'utf8',
  );
  const lines = requirements.split('\n');
  const starts: number[] = [];
  for (const [index, line] of lines.entries())
    if (/^[a-z0-9][a-z0-9._-]*==/iu.test(line)) starts.push(index);
  const blocks = new Map<string, string>();
  for (const [position, start] of starts.entries()) {
    const end =
      position + 1 === starts.length ? lines.length : starts[position + 1]!;
    const name = lines[start]!.split('==')[0]!
      .toLowerCase()
      .replaceAll('_', '-');
    blocks.set(name, `${lines.slice(start, end).join('\n').trimEnd()}\n`);
  }
  const minimal = ['img2pdf', 'pillow', 'pikepdf', 'lxml', 'packaging'].map(
    (name) => {
      const block = blocks.get(name);
      if (!block) throw new Error(`Pinned requirement ${name} missing`);
      return block;
    },
  );
  const directory = await mkdtemp(join(tmpdir(), 'lexon-img2pdf-reqs-'));
  const requirementsPath = join(directory, 'requirements.txt');
  await writeFile(requirementsPath, minimal.join(''), 'utf8');
  await execFileAsync('python3', ['-m', 'venv', venv]);
  await execFileAsync(`${venv}/bin/pip`, [
    'install',
    '--require-hashes',
    '--no-deps',
    '-r',
    requirementsPath,
  ]);
  await rm(directory, { recursive: true, force: true });
  if (!(await exact(python)))
    throw new Error('Exact img2pdf test toolchain installation failed');
  return python;
}

async function cloneUpgradeDb(services: FileServices) {
  const id = randomBytes(12).toString('hex');
  const dbName = `lexon_test_${id}`;
  const adminUrl = new URL(services.migratorUrl);
  adminUrl.username = 'postgres';
  adminUrl.pathname = '/postgres';
  const adminConnection = adminUrl.toString();
  const password = decodeURIComponent(adminUrl.password);
  const cloned: FileServices = {
    ...services,
    dbName,
    appUrl: roleUrl(adminConnection, 'lexon_app', password, dbName),
    authUrl: roleUrl(adminConnection, 'lexon_auth', password, dbName),
    migratorUrl: roleUrl(adminConnection, 'lexon_migrator', password, dbName),
    queuePrefix: `${services.queuePrefix}_${id}`,
  };
  await cloneDatabase(adminConnection, services.dbName, dbName);
  return {
    services: cloned,
    drop: () => dropDatabase(adminConnection, dbName),
  };
}

test('migration 0066 rewinds accepted types/conversion state and replays forward', async ({
  services,
}) => {
  const cloned = await cloneUpgradeDb(services);
  const migratorUrl = cloned.services.migratorUrl;
  const when0065 = 1793438400065;
  const when0066 = 1793438400066;
  try {
    await revertDocumentAcceptedTypes0066ForUpgradeTest(migratorUrl);
    const probe = await openBackendClient(migratorUrl);
    try {
      const facts = async () =>
        (
          await probe.query<{
            tip: string;
            processingMetadata: number;
            migration0066: number;
            constraints: string;
            claimDef: string;
            advanceDef: string;
            retryDef: string;
            validatorDef: string;
          }>(
            `SELECT
               max(created_at)::text AS tip,
               (SELECT count(*)::int FROM information_schema.columns
                 WHERE table_schema='app' AND table_name='document_versions'
                   AND column_name='processing_metadata') AS "processingMetadata",
               (SELECT count(*)::int FROM drizzle.__drizzle_migrations
                 WHERE created_at=${when0066}) AS "migration0066",
               (SELECT coalesce(string_agg(pg_get_constraintdef(oid),' '),''::text)
                  FROM pg_constraint WHERE conrelid='app.document_versions'::regclass AND contype='c') AS constraints,
               (SELECT pg_get_functiondef('ops.document_processing_claim(uuid,uuid,uuid,integer)'::regprocedure)) AS "claimDef",
               (SELECT pg_get_functiondef('ops.document_processing_advance(uuid,uuid,uuid,text)'::regprocedure)) AS "advanceDef",
               (SELECT pg_get_functiondef('ops.document_retry(uuid,uuid,uuid,uuid)'::regprocedure)) AS "retryDef",
               -- Capture-delegate aware: post-0079 the canonical name is a
               -- Capture-delegate aware: post-0077/0078 the canonical name is a
               -- Capture-delegate aware: with capture-delegate migrations the
               -- dispatcher and the monolith lives under pre_<migration> names, so
               -- the probe aggregates the whole validator family. Rewind unwinds
               -- the captures (renames eliminate the pre_ functions), keeping the
               -- negative assertion exact.
               (SELECT coalesce(string_agg(pg_get_functiondef(p.oid), ' '), '')
                  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'auth' AND p.proname LIKE 'lexon\\_validate\\_audit%') AS "validatorDef"
             FROM drizzle.__drizzle_migrations`,
          )
        ).rows[0]!;

      const rewound = await facts();
      expect(rewound.tip).toBe(String(when0065));
      expect(rewound.processingMetadata).toBe(0);
      expect(rewound.migration0066).toBe(0);
      expect(rewound.constraints).not.toContain('image/png');
      expect(rewound.constraints).not.toContain(`'converting'`);
      expect(rewound.claimDef).not.toContain('convertedPdfObjectId');
      expect(rewound.advanceDef).not.toContain(`'converting'`);
      expect(rewound.retryDef).not.toContain(`'converting'`);
      expect(rewound.validatorDef).not.toContain('image_decode_failed');

      await migrateDatabase(migratorUrl);
      const replayed = await facts();
      // The final tip is the newest journal entry by construction — the
      // assertion tracks the migration chain rather than a hardcoded when,
      // because every newer migration shifts it.
      const journal = JSON.parse(
        await readFile(
          new URL('../../drizzle/meta/_journal.json', import.meta.url),
          'utf8',
        ),
      ) as { entries: Array<{ when: number }> };
      const newestWhen = Math.max(...journal.entries.map((e) => e.when));
      expect(replayed.tip).toBe(String(newestWhen));
      expect(replayed.processingMetadata).toBe(1);
      expect(replayed.migration0066).toBe(1);
      for (const mediaType of [
        'application/msword',
        'image/png',
        'image/jpeg',
        'image/tiff',
      ])
        expect(replayed.constraints).toContain(mediaType);
      expect(replayed.constraints).toContain(`'converting'`);
      expect(replayed.claimDef).toContain('convertedPdfObjectId');
      expect(replayed.advanceDef).toContain(`'converting'`);
      expect(replayed.retryDef).toContain(`'converting'`);
      expect(replayed.validatorDef).toContain('image_decode_failed');
      expect(replayed.validatorDef).toContain('conversion_failed');
    } finally {
      await probe.end().catch(() => undefined);
    }
  } finally {
    await cloned.drop();
  }
});

async function boot(services: FileServices) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-convert-${randomUUID()}.json`,
  );
  const app = await createTestApi(loadRuntimeConfig('api', env));
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const proof = await createAuthFixture(services, { secret: env.AUTH_SECRET });
  const organizations = createOrganizationInspector(services);
  const pools = createPlatformPools(services);
  const security = securityHarness(proof);
  const switching = new OrganizationSwitchService(
    new IdentitySessionService(proof.integration),
  );
  async function activate(user: { cookieHeaders: Headers }, orgId: string) {
    await security.identity(user.cookieHeaders, (identity) =>
      switching.select(identity, orgId),
    );
  }
  const owner = await proof.signIn({
    body: {
      name: 'Convert owner',
      email: `${randomUUID()}@example.test`,
      password,
    },
  });
  const team = await organizations.seedTeam([owner.userId]);
  await activate(owner, team.id);
  const headers = new Headers(owner.cookieHeaders);
  headers.set('content-type', 'application/json');
  headers.set('origin', 'http://localhost:3000');
  const created = await fetch(`${origin}/api/projects`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'Conversion matter' }),
  });
  if (created.status !== 201)
    throw new Error(`Project fixture failed: HTTP ${created.status}`);
  const project = (await created.json()) as { id: string };
  return {
    origin,
    owner,
    team,
    projectId: project.id,
    pools,
    jsonHeaders: headers,
    close: async () => {
      await app.close();
      await pools.close();
    },
  };
}

type Boot = Awaited<ReturnType<typeof boot>>;

async function uploadAndComplete(
  api: Boot,
  input: { name: string; mediaType: string; bytes: Uint8Array },
) {
  const manifest = {
    fileId: randomUUID(),
    name: input.name,
    mediaType: input.mediaType,
    sizeBytes: input.bytes.length,
    sha256: sha256hex(input.bytes),
    duplicateAction: 'keep_both',
  };
  const created = await fetch(
    `${api.origin}/api/projects/${api.projectId}/upload-sessions`,
    {
      method: 'POST',
      headers: api.jsonHeaders,
      body: JSON.stringify({ files: [manifest] }),
    },
  );
  expect(created.status).toBe(201);
  const session = (await created.json()) as {
    id: string;
    files: { id: string; uploadUrl?: string }[];
  };
  const file = session.files[0]!;
  const put = await fetch(file.uploadUrl!, {
    method: 'PUT',
    headers: {
      'content-type': input.mediaType,
      'x-amz-checksum-sha256': checksumBase64(input.bytes),
    },
    body: Buffer.from(input.bytes),
  });
  expect(put.status).toBe(200);
  const complete = await fetch(
    `${api.origin}/api/projects/${api.projectId}/upload-sessions/${session.id}/files/${file.id}/complete`,
    { method: 'POST', headers: api.jsonHeaders },
  );
  expect(complete.status).toBe(200);
  const completed = (await complete.json()) as {
    state: string;
    refusalReason: string | null;
    documentId: string | null;
    documentVersionId: string | null;
  };
  return { session, file, completed };
}

async function installStageInstrumentation(
  pools: ReturnType<typeof createPlatformPools>,
) {
  await pools.migrator.query(`
    CREATE TABLE IF NOT EXISTS app.document_version_stage_log(
      id bigserial PRIMARY KEY,
      version_id uuid NOT NULL,
      old_status text,
      new_status text,
      old_stage text,
      new_stage text
    );
    CREATE OR REPLACE FUNCTION app.document_version_stage_log_trigger()
    RETURNS trigger LANGUAGE plpgsql AS $trigger$
    BEGIN
      IF OLD.status IS DISTINCT FROM NEW.status OR OLD.stage IS DISTINCT FROM NEW.stage THEN
        INSERT INTO app.document_version_stage_log(version_id,old_status,new_status,old_stage,new_stage)
        VALUES(NEW.id,OLD.status,NEW.status,OLD.stage,NEW.stage);
      END IF;
      RETURN NEW;
    END;
    $trigger$;
    DROP TRIGGER IF EXISTS document_version_stage_log ON app.document_versions;
    CREATE TRIGGER document_version_stage_log AFTER UPDATE ON app.document_versions
    FOR EACH ROW EXECUTE FUNCTION app.document_version_stage_log_trigger();
  `);
}

test('PNG and multi-page TIFF uploads convert end-to-end; magic and original validation remain ordered before conversion', async ({
  services,
}) => {
  const api = await boot(services);
  const images = readContainerImages(
    new URL('../../../config/container-images.env', import.meta.url).pathname,
  );
  const fixture = readFileSync(
    new URL('../../../infra/clamav/eicar.hdb', import.meta.url),
  );
  const clamd = await new GenericContainer(images.clamav)
    .withCommand(['--foreground'])
    .withEnvironment({
      CLAMD_CONF_TCPAddr: '0.0.0.0',
      CLAMD_CONF_DatabaseDirectory: '/fixture-db',
    })
    .withCopyContentToContainer([
      { content: fixture, target: '/fixture-db/eicar.hdb', mode: 0o644 },
    ])
    .withExposedPorts(3310)
    .withWaitStrategy(Wait.forListeningPorts())
    .withStartupTimeout(120000)
    .start();
  const db = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  const storage = new S3Storage({
    endpoint: services.s3.endpoint,
    bucket: services.s3.bucket,
    region: 'us-east-1',
    credentials: services.s3.credentials,
    healthTimeoutMs: 2000,
  });
  try {
    await installStageInstrumentation(api.pools);
    const python = await ensureExactImg2pdfPython();
    const processor = new DocumentProcessor({
      database: db,
      storage,
      encrypted: new EncryptedObjectStorage(storage),
      scanPort: new ClamdClient({
        host: clamd.getHost(),
        port: clamd.getMappedPort(3310),
      }),
      keys: createOrganizationKeyProvider({
        activeKekKid: 'test-kek',
        resolveKek: () => new Uint8Array(32).fill(7),
      }),
      imageConverter: new Img2pdfImageConverter({
        pythonPath: python,
        runnerPath: new URL(
          '../../ocr-driver/img2pdf_convert.py',
          import.meta.url,
        ).pathname,
        timeoutMs: 30000,
      }),
      imageDefaultDpi: 300,
    });
    const execute = async (versionId: string) =>
      processor.execute({
        outboxId: randomUUID(),
        type: 'document.process.v1',
        ctx: { orgId: api.team.id, userId: api.owner.userId },
        payload: { documentVersionId: versionId },
      });
    const transitions = async (versionId: string) =>
      (
        await api.pools.migrator.query<{
          new_status: string;
          new_stage: string | null;
        }>(
          `SELECT new_status, new_stage FROM app.document_version_stage_log
             WHERE version_id=$1 ORDER BY id`,
          [versionId],
        )
      ).rows;

    // JPEG bytes renamed as PNG are refused at complete-time magic
    // verification, before any document/version can exist.
    const renamed = await uploadAndComplete(api, {
      name: 'renamed.png',
      mediaType: 'image/png',
      bytes: bytes(JPEG_BYTES),
    });
    expect(renamed.completed).toEqual(
      expect.objectContaining({
        state: 'refused',
        refusalReason: 'magic_mismatch',
        documentId: null,
        documentVersionId: null,
      }),
    );

    // PNG: full upload path, real scan, original validation, exact pinned
    // img2pdf conversion, converted-PDF validation, extraction, indexing.
    const pngBytes = bytes(PNG_30);
    const png = await uploadAndComplete(api, {
      name: 'scan.png',
      mediaType: 'image/png',
      bytes: pngBytes,
    });
    expect(png.completed.state).toBe('completed');
    const pngVersionId = png.completed.documentVersionId!;
    expect(await execute(pngVersionId)).toBe('complete');
    const pngRow = (
      await api.pools.migrator.query<{
        status: string;
        page_count: number;
        low_text_pages: number[];
        converted_pdf_object_id: string;
        processing_metadata: Record<string, unknown>;
        document_id: string;
      }>(
        `SELECT status,page_count,low_text_pages,converted_pdf_object_id,processing_metadata,document_id
           FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [api.team.id, pngVersionId],
      )
    ).rows[0]!;
    expect(pngRow.status).toBe('ready');
    expect(pngRow.page_count).toBe(1);
    expect(pngRow.low_text_pages).toEqual([1]);
    expect(pngRow.processing_metadata).toEqual(
      expect.objectContaining({
        image_conversion: expect.objectContaining({
          dpi_default: 300,
          dpi_fallback_used: true,
          frame_count: 1,
        }),
      }),
    );
    expect(
      (await transitions(pngVersionId)).map((row) => row.new_status),
    ).toEqual([
      'scanning',
      'validating',
      'converting',
      'validating',
      'extracting',
      'chunking',
      'ready',
    ]);
    const pngConvertedKey = convertedPdfObjectKey({
      orgId: api.team.id,
      documentId: pngRow.document_id,
      versionId: pngVersionId,
      objectId: pngRow.converted_pdf_object_id,
    });
    expect(await storage.head(pngConvertedKey)).not.toBeNull();
    const pngChunks = await api.pools.migrator.query(
      'SELECT count(*)::int AS n FROM app.document_chunks WHERE org_id=$1 AND document_version_id=$2',
      [api.team.id, pngVersionId],
    );
    expect(pngChunks.rows[0]?.n).toBe(0);

    // Multi-page TIFF: every frame becomes a page and every page is low-text.
    const tiffBytes = bytes(TIFF_TWO_PAGE);
    const tiff = await uploadAndComplete(api, {
      name: 'scan.tiff',
      mediaType: 'image/tiff',
      bytes: tiffBytes,
    });
    expect(tiff.completed.state).toBe('completed');
    const tiffVersionId = tiff.completed.documentVersionId!;
    expect(await execute(tiffVersionId)).toBe('complete');
    const tiffRow = (
      await api.pools.migrator.query<{
        status: string;
        page_count: number;
        low_text_pages: number[];
        converted_pdf_object_id: string;
        processing_metadata: Record<string, unknown>;
        document_id: string;
      }>(
        `SELECT status,page_count,low_text_pages,converted_pdf_object_id,processing_metadata,document_id
           FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [api.team.id, tiffVersionId],
      )
    ).rows[0]!;
    expect(tiffRow.status).toBe('ready');
    expect(tiffRow.page_count).toBe(2);
    expect(tiffRow.low_text_pages).toEqual([1, 2]);
    expect(tiffRow.processing_metadata).toEqual(
      expect.objectContaining({
        image_conversion: expect.objectContaining({
          dpi_default: 300,
          dpi_fallback_used: true,
          frame_count: 2,
        }),
      }),
    );
    const tiffConvertedKey = convertedPdfObjectKey({
      orgId: api.team.id,
      documentId: tiffRow.document_id,
      versionId: tiffVersionId,
      objectId: tiffRow.converted_pdf_object_id,
    });
    expect(await storage.head(tiffConvertedKey)).not.toBeNull();
    const tiffChunks = await api.pools.migrator.query(
      'SELECT count(*)::int AS n FROM app.document_chunks WHERE org_id=$1 AND document_version_id=$2',
      [api.team.id, tiffVersionId],
    );
    expect(tiffChunks.rows[0]?.n).toBe(0);

    // A header-valid but huge image must stop in original validation. The
    // row-transition instrumentation is the strict ordering proof: no
    // converting transition exists before terminal failure.
    const malformedBytes = pngWithDimensions(10000, 5001);
    const malformed = await uploadAndComplete(api, {
      name: 'huge.png',
      mediaType: 'image/png',
      bytes: malformedBytes,
    });
    expect(malformed.completed.state).toBe('completed');
    const malformedVersionId = malformed.completed.documentVersionId!;
    expect(await execute(malformedVersionId)).toBe('complete');
    const malformedRow = (
      await api.pools.migrator.query<{
        status: string;
        stage: string;
        reason_code: string;
        converted_pdf_object_id: string | null;
      }>(
        `SELECT status,stage,reason_code,converted_pdf_object_id
           FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [api.team.id, malformedVersionId],
      )
    ).rows[0]!;
    expect(malformedRow).toEqual({
      status: 'failed',
      stage: 'validating',
      reason_code: 'image_decode_failed',
      converted_pdf_object_id: null,
    });
    const malformedTransitions = await transitions(malformedVersionId);
    expect(malformedTransitions.map((row) => row.new_status)).toEqual([
      'scanning',
      'validating',
      'failed',
    ]);
    expect(malformedTransitions.map((row) => row.new_status)).not.toContain(
      'converting',
    );
  } finally {
    await db.close();
    await storage.close();
    await clamd.stop();
    await api.close();
  }
}, 180000);
