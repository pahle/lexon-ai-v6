/** Worker-side client for the LibreOffice conversion sandbox (spec §3.5,
 * reviewer-ruled protocol). The sandbox speaks exactly one conversion verb:
 * POST /convert with a required Content-Length capped at the F7 50 MiB file
 * limit answers PDF bytes (200), busy (503), timeout (504), or conversion
 * failure (422). The request carries bytes only — no object keys, document
 * names, or tenant identifiers ever appear in the path, headers, or body
 * beyond the plaintext itself.
 *
 * Timeout invariant: the client timeout must be configured strictly longer
 * than the sandbox wrapper's kill timeout. The wrapper then always answers
 * first, a killed conversion arrives as the distinct timeout outcome, and a
 * client abort is never the mechanism that enforces a conversion timeout.
 * The invariant is enforced here at construction and fail-closed at startup
 * in the worker configuration.
 *
 * Transport errors, client aborts, and protocol violations all collapse into
 * LibreOfficeUnavailableError with a fixed message: endpoint addresses,
 * socket details, and response bytes never enter errors or logs. */
export type LibreOfficeConversionOutcome =
  | { status: 'converted'; pdf: Uint8Array }
  | { status: 'busy' }
  | { status: 'timeout' }
  | { status: 'conversion_failed' };

export interface LibreOfficeConversionPort {
  convertToPdf(plaintext: Uint8Array): Promise<LibreOfficeConversionOutcome>;
}

export class LibreOfficeUnavailableError extends Error {
  constructor() {
    super('Conversion sandbox unavailable');
    this.name = 'LibreOfficeUnavailableError';
  }
}

export interface LibreOfficeClientOptions {
  host: string;
  port: number;
  /** Client wall-clock timeout; must strictly exceed killTimeoutMs. */
  clientTimeoutMs: number;
  /** The sandbox wrapper kill timeout this client is configured against. */
  killTimeoutMs: number;
  /** Hard cap on the request body; defaults to the F7 50 MiB file limit. */
  maxBodyBytes?: number;
}

const DEFAULT_MAX_BODY_BYTES = 50 * 1024 * 1024;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d];

export class LibreOfficeClient implements LibreOfficeConversionPort {
  readonly #host: string;
  readonly #port: number;
  readonly #clientTimeoutMs: number;
  readonly #maxBodyBytes: number;

  constructor(options: LibreOfficeClientOptions) {
    if (
      !Number.isSafeInteger(options.port) ||
      options.port < 1 ||
      options.port > 65535 ||
      typeof options.host !== 'string' ||
      options.host.length === 0
    )
      throw new Error('Invalid LibreOffice sandbox configuration');
    if (
      !Number.isSafeInteger(options.killTimeoutMs) ||
      options.killTimeoutMs < 1 ||
      !Number.isSafeInteger(options.clientTimeoutMs) ||
      options.clientTimeoutMs < 1 ||
      options.clientTimeoutMs <= options.killTimeoutMs
    )
      throw new Error(
        'LibreOffice client timeout must exceed the sandbox kill timeout',
      );
    this.#host = options.host;
    this.#port = options.port;
    this.#clientTimeoutMs = options.clientTimeoutMs;
    this.#maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  }

  async convertToPdf(
    plaintext: Uint8Array,
  ): Promise<LibreOfficeConversionOutcome> {
    if (plaintext.length > this.#maxBodyBytes)
      throw new Error('Conversion input exceeds the contract cap');
    let response: Response;
    try {
      response = await fetch(`http://${this.#host}:${this.#port}/convert`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: Buffer.from(plaintext),
        signal: AbortSignal.timeout(this.#clientTimeoutMs),
      });
    } catch {
      throw new LibreOfficeUnavailableError();
    }
    if (response.status === 503) return { status: 'busy' };
    if (response.status === 504) return { status: 'timeout' };
    if (response.status === 422) return { status: 'conversion_failed' };
    if (response.status !== 200) throw new LibreOfficeUnavailableError();
    let body: Uint8Array;
    try {
      body = new Uint8Array(await response.arrayBuffer());
    } catch {
      throw new LibreOfficeUnavailableError();
    }
    if (
      body.length < PDF_MAGIC.length ||
      !PDF_MAGIC.every((byte, index) => body[index] === byte)
    )
      throw new LibreOfficeUnavailableError();
    return { status: 'converted', pdf: body };
  }
}
