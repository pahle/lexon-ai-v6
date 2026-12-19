import { Socket } from 'node:net';
import type { Readable } from 'node:stream';

export interface ClamdScanPort {
  probe(): Promise<'up' | 'down'>;
  scan(stream: Readable): Promise<'clean' | 'infected'>;
}

export interface ClamdClientOptions {
  host: string;
  port: number;
  /** Bounded wait for connect/response; the scan itself is byte-paced. */
  timeoutMs?: number;
  /** Idle socket deadline. Progress in either direction resets it. */
  idleTimeoutMs?: number;
  /** Floor for the whole scan, before size scaling. */
  totalBaseMs?: number;
  /** Additional whole-scan budget per streamed MiB. */
  totalPerMebibyteMs?: number;
  maxChunkBytes?: number;
}

/** Thrown for socket errors, timeouts, and protocol garbage — the pipeline
 * classifies this as scan_unavailable and never sees endpoint details. */
export class ClamdUnavailableError extends Error {
  constructor() {
    super('Scan unavailable');
    this.name = 'ClamdUnavailableError';
  }
}

/** Raw clamd TCP client. Speaks null-terminated commands: INSTREAM frames
 * chunks as 4-byte big-endian lengths followed by a zero-length terminator;
 * VERSIONCOMMANDS probes liveness. The daemon lives on the isolated sandbox
 * network — endpoint addresses and response bytes never enter errors or
 * logs beyond the safe unavailable class. */
export class ClamdClient implements ClamdScanPort {
  readonly #timeoutMs: number;
  readonly #idleTimeoutMs: number;
  readonly #totalBaseMs: number;
  readonly #totalPerMebibyteMs: number;
  readonly #maxChunkBytes: number;

  constructor(private readonly options: ClamdClientOptions) {
    if (
      !Number.isSafeInteger(options.port) ||
      options.port < 1 ||
      options.port > 65535
    )
      throw new Error('Invalid clamd configuration');
    this.#timeoutMs = options.timeoutMs ?? 5000;
    this.#idleTimeoutMs = options.idleTimeoutMs ?? 5000;
    this.#totalBaseMs = options.totalBaseMs ?? 15_000;
    this.#totalPerMebibyteMs = options.totalPerMebibyteMs ?? 1_000;
    this.#maxChunkBytes = options.maxChunkBytes ?? 65536;
  }

  async probe(): Promise<'up' | 'down'> {
    try {
      const banner = await this.#roundtrip('zVERSIONCOMMANDS\0');
      return banner.includes('ClamAV') ? 'up' : 'down';
    } catch {
      return 'down';
    }
  }

  async scan(stream: Readable): Promise<'clean' | 'infected'> {
    const socket = new Socket();
    socket.setNoDelay(true);
    try {
      await this.#connect(socket);
      socket.setTimeout(this.#idleTimeoutMs);
      socket.write('zINSTREAM\0');
      let responseLine = '';
      let resolved: ((line: string) => void) | undefined;
      let rejected: ((error: Error) => void) | undefined;
      const response = new Promise<string>((resolve, reject) => {
        resolved = resolve;
        rejected = reject;
      });
      let responseBuffer = Buffer.alloc(0);
      socket.on('data', (data: Buffer) => {
        responseBuffer = Buffer.concat([responseBuffer, data]);
        // z-mode answers are null-terminated like the commands themselves;
        // tolerate a newline as well since some builds end lines both ways.
        const nul = responseBuffer.indexOf(0);
        const newline = responseBuffer.indexOf(0x0a);
        const cut = nul >= 0 && (newline < 0 || nul < newline) ? nul : newline;
        if (cut >= 0) {
          responseLine = responseBuffer.subarray(0, cut).toString('latin1');
          resolved?.(responseLine);
        }
      });
      socket.on('error', () => rejected?.(new ClamdUnavailableError()));
      let streamedBytes = 0;
      let timer: NodeJS.Timeout | undefined;
      const resetTotalTimer = () => {
        if (timer) clearTimeout(timer);
        const sizeBudget =
          this.#totalBaseMs +
          Math.ceil(streamedBytes / (1024 * 1024)) *
            this.#totalPerMebibyteMs;
        timer = setTimeout(
          () => rejected?.(new ClamdUnavailableError()),
          sizeBudget,
        );
      };
      resetTotalTimer();
      socket.on('timeout', () => rejected?.(new ClamdUnavailableError()));
      try {
        for await (const piece of stream) {
          let buffer = Buffer.isBuffer(piece) ? piece : Buffer.from(piece);
          while (buffer.length > 0) {
            const slice = buffer.subarray(0, this.#maxChunkBytes);
            const header = Buffer.alloc(4);
            header.writeUInt32BE(slice.length, 0);
            if (!socket.write(header) || !socket.write(slice))
              await new Promise<void>((resolve) =>
                socket.once('drain', resolve),
              );
            streamedBytes += slice.length;
            resetTotalTimer();
            buffer = buffer.subarray(slice.length);
          }
        }
        const terminator = Buffer.alloc(4);
        socket.write(terminator);
        const line = await response;
        if (line.trimEnd() === 'stream: OK') return 'clean';
        if (/^stream: .+ FOUND/.test(line)) return 'infected';
        // Anything else — error lines, truncations, garbage — is the daemon
        // failing to scan, never a clean bill.
        throw new ClamdUnavailableError();
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (error) {
      if (error instanceof ClamdUnavailableError) throw error;
      throw new ClamdUnavailableError();
    } finally {
      socket.destroy();
    }
  }

  async #roundtrip(command: string): Promise<string> {
    const socket = new Socket();
    try {
      await this.#connect(socket);
      socket.write(command);
      const chunks: Buffer[] = [];
      const answer = await Promise.race([
        new Promise<string>((resolve) => {
          socket.on('data', (data: Buffer) => {
            chunks.push(data);
            const joined = Buffer.concat(chunks);
            if (joined.includes('\n') || joined.indexOf(0) >= 0)
              resolve(joined.toString('latin1'));
          });
          socket.on('end', () =>
            resolve(Buffer.concat(chunks).toString('latin1')),
          );
        }),
        new Promise<string>((_, reject) =>
          setTimeout(
            () => reject(new ClamdUnavailableError()),
            this.#timeoutMs,
          ),
        ),
      ]);
      return answer;
    } finally {
      socket.destroy();
    }
  }

  async #connect(socket: Socket): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new ClamdUnavailableError()),
        this.#timeoutMs,
      );
      socket.connect(this.options.port, this.options.host, () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once('error', () => {
        clearTimeout(timer);
        reject(new ClamdUnavailableError());
      });
    });
  }
}
