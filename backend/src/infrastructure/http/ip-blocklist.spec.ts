import { describe, expect, it } from 'vitest';
import {
  classifyIp,
  embeddedIpv4,
  parseIpv4,
  parseIpv6,
} from './ip-blocklist.js';

describe('parseIpv4', () => {
  it('accepts canonical dotted quads', () => {
    expect(parseIpv4('8.8.8.8')?.bytes).toEqual(new Uint8Array([8, 8, 8, 8]));
    expect(parseIpv4('1.2.3.4')?.family).toBe(4);
  });
  it('rejects octal-bypass leading zeros and non-canonical forms', () => {
    for (const input of [
      '010.0.0.1',
      '001.2.3.4',
      '0x7f.0.0.1',
      '2130706433', // decimal integer form
      '127.1', // shortened form
      '127.0.0',
      '256.1.1.1',
      '1.2.3.256',
      '1.2.3',
      '1.2.3.4.5',
      '',
    ])
      expect(parseIpv4(input), input).toBeNull();
  });
});

describe('parseIpv6', () => {
  it('accepts canonical and compressed forms', () => {
    expect(parseIpv6('::1')?.family).toBe(6);
    expect(parseIpv6('2001:db8::1')?.bytes[0]).toBe(0x20);
    expect(parseIpv6('fe80::1')?.bytes[1]).toBe(0x80);
    expect(parseIpv6('::')).not.toBeNull();
  });
  it('parses the embedded-IPv4 tail form', () => {
    const mapped = parseIpv6('::ffff:127.0.0.1');
    expect(mapped).not.toBeNull();
    expect(embeddedIpv4(mapped!.bytes)).toEqual(new Uint8Array([127, 0, 0, 1]));
  });
  it('rejects zone ids and malformed input', () => {
    for (const input of ['fe80::1%eth0', ':::', '1::2::3', 'gggg::1', ''])
      expect(parseIpv6(input), input).toBeNull();
  });
});

describe('embeddedIpv4', () => {
  it('unwraps mapped and NAT64 forms', () => {
    const mapped = parseIpv6('::ffff:10.1.2.3')!.bytes;
    expect(embeddedIpv4(mapped)).toEqual(new Uint8Array([10, 1, 2, 3]));
    const nat64 = parseIpv6('64:ff9b::10.1.2.3')!.bytes;
    expect(embeddedIpv4(nat64)).toEqual(new Uint8Array([10, 1, 2, 3]));
  });
  it('returns null for native v6', () => {
    expect(embeddedIpv4(parseIpv6('2001:db8::1')!.bytes)).toBeNull();
  });
});

describe('classifyIp blocked matrix', () => {
  const blocked = [
    '0.0.0.0',
    '10.0.0.1',
    '10.255.255.255',
    '100.64.0.1', // CGNAT
    '100.127.255.255',
    '127.0.0.1',
    '127.255.255.255',
    '169.254.169.254', // cloud metadata
    '169.254.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.1',
    '192.168.0.1',
    '192.168.255.255',
    '198.18.0.1', // benchmarking
    '224.0.0.1', // multicast
    '239.255.255.255',
    '240.0.0.1', // reserved
    '255.255.255.255',
    '::',
    '::1',
    'fc00::1', // ULA
    'fd00::1',
    'fe80::1', // link-local
    'ff02::1', // multicast
    // Embedded/mapped bypass forms of private v4:
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:169.254.169.254',
    '64:ff9b::127.0.0.1',
    '64:ff9b::192.168.1.1',
  ];
  it.each(blocked)('blocks %s', (input) => {
    expect(classifyIp(input)).toBe('blocked');
  });
  const publicIps = [
    '8.8.8.8',
    '1.1.1.1',
    '172.15.255.255', // just outside the private /12
    '172.32.0.1',
    '100.63.255.255', // just outside CGNAT /10
    '100.128.0.1',
    '192.0.2.1', // documentation prefix is NOT blocked (non-routable anyway)
    '2001:db8::1', // documentation v6 likewise
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8', // mapped public is public
  ];
  it.each(publicIps)('allows %s', (input) => {
    expect(classifyIp(input)).toBe('public');
  });
  it('fails closed on unparseable input', () => {
    for (const input of ['010.0.0.1', '127.1', '0x7f000001', 'not-an-ip', ''])
      expect(classifyIp(input)).toBe('unparseable');
  });
});
