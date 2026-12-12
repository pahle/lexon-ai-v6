// Canonical IP parsing and the SSRF blocked-address matrix (F11 spec S3).
// Parsing accepts canonical forms ONLY — no decimal/octal/hex or shortened
// IPv4 notations, no zone ids — so validation can never be bypassed through
// notation ambiguity. Anything unparseable is treated as blocked (fail-closed).

export type ParsedIp =
  | { readonly family: 4; readonly bytes: Uint8Array }
  | { readonly family: 6; readonly bytes: Uint8Array };

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function parseIpv4(input: string): ParsedIp | null {
  const match = IPV4_RE.exec(input);
  if (!match) return null;
  const bytes = new Uint8Array(4);
  for (let index = 0; index < 4; index += 1) {
    const part = match[index + 1]!;
    // Reject leading zeros — "010" is the classic octal-bypass notation.
    if (part.length > 1 && part.startsWith('0')) return null;
    const value = Number(part);
    if (value > 255) return null;
    bytes[index] = value;
  }
  return { family: 4, bytes };
}

// Parses canonical IPv6 per RFC 4291 (including "::" compression) plus the
// embedded-IPv4 tail form used by mapped/translated addresses.
export function parseIpv6(input: string): ParsedIp | null {
  if (input.length > 45 || input.length < 2) return null;
  if (input.includes('%')) return null; // zone ids rejected outright
  const compressed = input.split('::');
  if (compressed.length > 2) return null;
  const parseGroup = (group: string): number | null => {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
    return parseInt(group, 16);
  };
  const expandTail = (
    tail: string,
  ): { groups: number[]; embeddedV4: Uint8Array | null } | null => {
    if (tail === '') return { groups: [], embeddedV4: null };
    const parts = tail.split(':');
    const last = parts[parts.length - 1]!;
    let embeddedV4: Uint8Array | null = null;
    if (last.includes('.')) {
      const v4 = parseIpv4(last);
      if (!v4) return null;
      embeddedV4 = v4.bytes;
      parts.pop();
      // The embedded form occupies the last two 16-bit groups.
      parts.push(((embeddedV4[0]! << 8) | embeddedV4[1]!).toString(16));
      parts.push(((embeddedV4[2]! << 8) | embeddedV4[3]!).toString(16));
    }
    const groups: number[] = [];
    for (const part of parts) {
      if (part === '') return null;
      const value = parseGroup(part);
      if (value === null) return null;
      groups.push(value);
    }
    return { groups, embeddedV4 };
  };
  const head = expandTail(compressed[0]!);
  if (!head) return null;
  let groups: number[];
  if (compressed.length === 2) {
    const tail = expandTail(compressed[1]!);
    if (!tail) return null;
    const missing = 8 - head.groups.length - tail.groups.length;
    if (missing < 1) return null;
    groups = [
      ...head.groups,
      ...new Array<number>(missing).fill(0),
      ...tail.groups,
    ];
  } else {
    if (head.groups.length !== 8) return null;
    groups = head.groups;
  }
  if (groups.length !== 8) return null;
  const bytes = new Uint8Array(16);
  groups.forEach((group, index) => {
    bytes[index * 2] = (group >> 8) & 0xff;
    bytes[index * 2 + 1] = group & 0xff;
  });
  return { family: 6, bytes };
}

export function parseIp(input: string): ParsedIp | null {
  return parseIpv4(input) ?? parseIpv6(input);
}

// Extracts the embedded IPv4 bytes from a mapped (::ffff:a.b.c.d) or NAT64
// (64:ff9b::a.b.c.d) address, or null when the address is native IPv6.
export function embeddedIpv4(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length !== 16) return null;
  const zero10 = bytes.slice(0, 10).every((byte) => byte === 0);
  if (zero10 && bytes[10] === 0xff && bytes[11] === 0xff)
    return bytes.slice(12, 16);
  // NAT64 well-known prefix 64:ff9b::/96.
  const nat64 =
    bytes[0] === 0x00 &&
    bytes[1] === 0x64 &&
    bytes[2] === 0xff &&
    bytes[3] === 0x9b &&
    bytes.slice(4, 12).every((byte) => byte === 0);
  if (nat64) return bytes.slice(12, 16);
  return null;
}

function v4In(bytes: Uint8Array, base: number[], prefixBits: number): boolean {
  let remaining = prefixBits;
  for (let index = 0; index < 4 && remaining > 0; index += 1) {
    const bits = Math.min(8, remaining);
    const mask = (0xff << (8 - bits)) & 0xff;
    if ((bytes[index]! & mask) !== ((base[index] ?? 0) & mask)) return false;
    remaining -= bits;
  }
  return true;
}

const IPV4_BLOCKED: ReadonlyArray<{ base: number[]; bits: number }> = [
  { base: [0, 0, 0, 0], bits: 8 }, // this-host
  { base: [10, 0, 0, 0], bits: 8 }, // private
  { base: [100, 64, 0, 0], bits: 10 }, // CGNAT
  { base: [127, 0, 0, 0], bits: 8 }, // loopback
  { base: [169, 254, 0, 0], bits: 16 }, // link-local incl. cloud metadata
  { base: [172, 16, 0, 0], bits: 12 }, // private
  { base: [192, 0, 0, 0], bits: 24 }, // IETF protocol assignments
  { base: [192, 168, 0, 0], bits: 16 }, // private
  { base: [198, 18, 0, 0], bits: 15 }, // benchmarking
  { base: [224, 0, 0, 0], bits: 4 }, // multicast
  { base: [240, 0, 0, 0], bits: 4 }, // reserved
];

function isBlockedV4(bytes: Uint8Array): boolean {
  return IPV4_BLOCKED.some(({ base, bits }) => v4In(bytes, base, bits));
}

function v4InBytes16(
  bytes: Uint8Array,
  base: number[],
  prefixBits: number,
): boolean {
  let remaining = prefixBits;
  for (let index = 0; index < 16 && remaining > 0; index += 1) {
    const bits = Math.min(8, remaining);
    const mask = (0xff << (8 - bits)) & 0xff;
    if ((bytes[index]! & mask) !== ((base[index] ?? 0) & mask)) return false;
    remaining -= bits;
  }
  return true;
}

const IPV6_BLOCKED: ReadonlyArray<{ base: number[]; bits: number }> = [
  { base: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], bits: 128 }, // ::
  { base: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1], bits: 128 }, // ::1
  { base: [0xfc, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], bits: 7 }, // ULA
  { base: [0xfe, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], bits: 10 }, // link-local
  { base: [0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], bits: 8 }, // multicast
];

export type IpVerdict = 'public' | 'blocked' | 'unparseable';

// The SSRF verdict for a literal IP string: embedded forms are unwrapped and
// validated as their embedded IPv4; anything unparseable is fail-closed.
export function classifyIp(input: string): IpVerdict {
  const parsed = parseIp(input);
  if (!parsed) return 'unparseable';
  if (parsed.family === 4)
    return isBlockedV4(parsed.bytes) ? 'blocked' : 'public';
  const embedded = embeddedIpv4(parsed.bytes);
  if (embedded) return isBlockedV4(embedded) ? 'blocked' : 'public';
  const blocked = IPV6_BLOCKED.some(({ base, bits }) =>
    v4InBytes16(parsed.bytes, base, bits),
  );
  return blocked ? 'blocked' : 'public';
}
