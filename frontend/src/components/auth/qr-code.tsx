// Minimal byte-mode QR encoder (error-correction level M) for TOTP setup URIs.
// Kept local so enrollment does not depend on an image service or a new package.

const ECC_CODEWORDS = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26] as const;
const ECC_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5] as const;
const PAD = [0xec, 0x11] as const;

function multiply(x: number, y: number) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z >>> 0;
}

function divisor(degree: number) {
  const result = Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = multiply(result[j]!, root);
      if (j + 1 < degree) result[j]! ^= result[j + 1]!;
    }
    root = multiply(root, 2);
  }
  return result;
}

function remainder(data: readonly number[], div: readonly number[]) {
  const result = Array<number>(div.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    for (const [index, coefficient] of div.entries())
      result[index]! ^= multiply(coefficient, factor);
  }
  return result;
}

function rawDataModules(version: number) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const alignCount = Math.floor(version / 7) + 2;
    result -= (25 * alignCount - 10) * alignCount - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

function appendBits(target: number[], value: number, length: number) {
  for (let i = length - 1; i >= 0; i--) target.push((value >>> i) & 1);
}

function dataCodewords(text: string, version: number) {
  const bytes = [...new TextEncoder().encode(text)];
  const total = Math.floor(rawDataModules(version) / 8);
  const capacity = total - ECC_CODEWORDS[version]! * ECC_BLOCKS[version]!;
  const bits: number[] = [];
  appendBits(bits, 4, 4); // byte mode
  appendBits(bits, bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) appendBits(bits, byte, 8);
  appendBits(bits, 0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8)
    data.push(
      bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0),
    );
  for (let padIndex = 0; data.length < capacity; padIndex++)
    data.push(PAD[padIndex % 2]!);
  if (bits.length > capacity * 8) throw new Error('QR value is too long');
  return { data, rawCodewords: total };
}

function addErrorCorrection(
  data: number[],
  version: number,
  rawCodewords: number,
) {
  const blockCount = ECC_BLOCKS[version]!;
  const eccLength = ECC_CODEWORDS[version]!;
  const shortBlocks = blockCount - (rawCodewords % blockCount);
  const shortLength = Math.floor(rawCodewords / blockCount);
  const gen = divisor(eccLength);
  const blocks: number[][] = [];
  let offset = 0;
  for (let index = 0; index < blockCount; index++) {
    const length = shortLength - eccLength + (index < shortBlocks ? 0 : 1);
    const dataBlock = data.slice(offset, offset + length);
    offset += length;
    const ecc = remainder(dataBlock, gen);
    if (index < shortBlocks) dataBlock.push(0);
    blocks.push([...dataBlock, ...ecc]);
  }
  const result: number[] = [];
  for (let column = 0; column < blocks[0]!.length; column++)
    for (const [index, block] of blocks.entries()) {
      if (column === shortLength - eccLength && index < shortBlocks) continue;
      result.push(block[column]!);
    }
  return result;
}

function alignmentPositions(version: number, size: number) {
  if (version === 1) return [] as number[];
  const count = Math.floor(version / 7) + 2;
  const step =
    version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  return [
    6,
    ...Array.from(
      { length: count - 1 },
      (_, i) => size - 7 - (count - 2 - i) * step,
    ),
  ];
}

function createMatrix(text: string) {
  const bytes = new TextEncoder().encode(text).length;
  const version = ECC_CODEWORDS.findIndex((ecc, index) => {
    if (index === 0 || !ecc) return false;
    const total = Math.floor(rawDataModules(index) / 8);
    return bytes + 2 <= total - ecc * ECC_BLOCKS[index]!;
  });
  if (version < 1) throw new Error('QR value is too long');
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () =>
    Array<boolean>(size).fill(false),
  );
  const functions = Array.from({ length: size }, () =>
    Array<boolean>(size).fill(false),
  );
  const setFunction = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y]![x] = dark;
    functions[y]![x] = true;
  };
  const finder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        setFunction(cx + dx, cy + dy, distance !== 2 && distance !== 4);
      }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  for (let i = 8; i < size - 8; i++) {
    setFunction(i, 6, i % 2 === 0);
    setFunction(6, i, i % 2 === 0);
  }
  const align = alignmentPositions(version, size);
  for (const [ayIndex, y] of align.entries())
    for (const [axIndex, x] of align.entries()) {
      const corner =
        (axIndex === 0 && ayIndex === 0) ||
        (axIndex === align.length - 1 && ayIndex === 0) ||
        (axIndex === 0 && ayIndex === align.length - 1);
      if (corner) continue;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          setFunction(
            x + dx,
            y + dy,
            Math.max(Math.abs(dx), Math.abs(dy)) !== 1,
          );
    }
  // Reserve format areas before masking, then draw real format bits afterwards.
  for (let i = 0; i <= 5; i++) {
    setFunction(8, i, false);
    setFunction(i, 8, false);
  }
  setFunction(7, 8, false);
  setFunction(8, 7, false);
  setFunction(8, 8, false);
  for (let i = 9; i < 15; i++) setFunction(14 - i, 8, false);
  for (let i = 0; i < 8; i++) setFunction(size - 1 - i, 8, false);
  for (let i = 8; i < 15; i++) setFunction(8, size - 15 + i, false);
  setFunction(8, size - 8, true);
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((bits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(a, b, bit);
      setFunction(b, a, bit);
    }
  }

  const { data } = dataCodewords(text, version);
  const codewords = addErrorCorrection(
    data,
    version,
    Math.floor(rawDataModules(version) / 8),
  );
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vertical = 0; vertical < size; vertical++)
      for (let column = 0; column < 2; column++) {
        const x = right - column;
        const y = upward ? size - 1 - vertical : vertical;
        if (functions[y]![x] || bitIndex >= codewords.length * 8) continue;
        const bit =
          ((codewords[bitIndex >>> 3]! >>> (7 - (bitIndex & 7))) & 1) !== 0;
        modules[y]![x] = bit;
        bitIndex++;
      }
  }
  // Fixed mask 0: (row + column) even. It is one of the eight masks every QR
  // reader must support; the format bits below name it explicitly.
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      if (!functions[y]![x] && (x + y) % 2 === 0)
        modules[y]![x] = !modules[y]![x];
  const mask = 0;
  const format = mask;
  let formatRemainder = format;
  for (let i = 0; i < 10; i++)
    formatRemainder =
      (formatRemainder << 1) ^ ((formatRemainder >>> 9) * 0x537);
  const formatBits = ((format << 10) | formatRemainder) ^ 0x5412;
  const bit = (index: number) => ((formatBits >>> index) & 1) !== 0;
  for (let i = 0; i <= 5; i++) {
    modules[i]![8] = bit(i);
    modules[8]![i] = bit(i);
  }
  modules[8]![7] = bit(6);
  modules[8]![8] = bit(7);
  modules[7]![8] = bit(8);
  for (let i = 9; i < 15; i++) modules[8]![14 - i] = bit(i);
  for (let i = 0; i < 8; i++) modules[8]![size - 1 - i] = bit(i);
  for (let i = 8; i < 15; i++) modules[size - 15 + i]![8] = bit(i);
  modules[size - 8]![8] = true;
  return modules;
}

export function QrCode({ value, label }: { value: string; label: string }) {
  const matrix = createMatrix(value);
  const size = matrix.length;
  const quiet = 4;
  return (
    <svg
      data-testid="authenticator-qr"
      role="img"
      aria-label={label}
      viewBox={`${-quiet} ${-quiet} ${size + quiet * 2} ${size + quiet * 2}`}
      className="size-44 rounded-lg border border-border bg-white p-2 text-[#111111]"
    >
      <rect
        x={-quiet}
        y={-quiet}
        width={size + quiet * 2}
        height={size + quiet * 2}
        fill="white"
      />
      {matrix.flatMap((row, y) =>
        row.map((dark, x) =>
          dark ? (
            <rect
              key={`${x}:${y}`}
              x={x}
              y={y}
              width="1"
              height="1"
              fill="currentColor"
            />
          ) : null,
        ),
      )}
    </svg>
  );
}
