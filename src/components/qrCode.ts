/**
 * Lightweight, zero-dependency, offline ISO/IEC 18004 QR Code SVG generator.
 * Supports Byte mode with Error Correction Level L for Versions 1..6 (up to 134 bytes),
 * ideal for LAN URLs like "http://192.168.1.42:8080" or PWA links without any CDN.
 */

interface QrVersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecCodewords: number;
  alignments: number[];
}

// ISO/IEC 18004 Level L single-block specs (Versions 1..5) + Version 6 (2 blocks of 68 data + 18 EC)
const VERSION_SPECS: Array<QrVersionSpec & { blocks: number }> = [
  { version: 1, size: 21, dataCodewords: 19, ecCodewords: 7, alignments: [], blocks: 1 },
  { version: 2, size: 25, dataCodewords: 34, ecCodewords: 10, alignments: [6, 18], blocks: 1 },
  { version: 3, size: 29, dataCodewords: 55, ecCodewords: 15, alignments: [6, 22], blocks: 1 },
  { version: 4, size: 33, dataCodewords: 80, ecCodewords: 20, alignments: [6, 26], blocks: 1 },
  { version: 5, size: 37, dataCodewords: 108, ecCodewords: 26, alignments: [6, 30], blocks: 1 },
  { version: 6, size: 41, dataCodewords: 136, ecCodewords: 18, alignments: [6, 34], blocks: 2 },
];

// GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

// Precomputed 15-bit Format Info strings for EC Level L (01) and mask patterns 0..7
const FORMAT_INFO_L = [
  0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976,
];

function encodeByteData(text: string): { spec: (typeof VERSION_SPECS)[number]; codewords: Uint8Array } {
  const bytes = new TextEncoder().encode(text);
  const spec = VERSION_SPECS.find((s) => bytes.length + 2 <= s.dataCodewords);
  if (!spec) {
    throw new Error(`QR payload too long (${bytes.length} bytes, max 134 bytes)`);
  }

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  // Mode indicator: Byte (0100) + 8-bit character count (Versions 1..9)
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  const maxBits = spec.dataCodewords * 8;
  // Terminator (up to 4 zero bits)
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  // Byte align
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataCodewords);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    data[idx++] = b;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (idx < spec.dataCodewords) {
    data[idx++] = padBytes[padIdx++ & 1];
  }

  // Split into RS blocks and interleave
  const blockDataLen = Math.floor(spec.dataCodewords / spec.blocks);
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = data.slice(b * blockDataLen, (b + 1) * blockDataLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeRemainder(slice, spec.ecCodewords));
  }

  const finalWords = new Uint8Array(spec.dataCodewords + spec.blocks * spec.ecCodewords);
  let out = 0;
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < spec.blocks; b++) {
      finalWords[out++] = dataBlocks[b][i];
    }
  }
  for (let i = 0; i < spec.ecCodewords; i++) {
    for (let b = 0; b < spec.blocks; b++) {
      finalWords[out++] = ecBlocks[b][i];
    }
  }

  return { spec, codewords: finalWords };
}

function buildQrMatrix(text: string): boolean[][] {
  const { spec, codewords } = encodeByteData(text);
  const n = spec.size;
  const grid: Array<Array<boolean>> = Array.from({ length: n }, () => new Array(n).fill(false));
  const isFunc: Array<Array<boolean>> = Array.from({ length: n }, () => new Array(n).fill(false));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    grid[r][c] = dark;
    isFunc[r][c] = true;
  };

  // Finder patterns + separators
  const placeFinder = (row: number, col: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || c < 0 || r >= n || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inOuter &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Alignment patterns
  for (const ar of spec.alignments) {
    for (const ac of spec.alignments) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === n - 7) || (ar === n - 7 && ac === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(ar + dr, ac + dc, dist !== 1);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
    if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
  }

  // Reserve format info zones + dark module
  for (let i = 0; i <= 8; i++) {
    if (!isFunc[8][i]) setFunc(8, i, false);
    if (!isFunc[i][8]) setFunc(i, 8, false);
  }
  for (let i = n - 8; i < n; i++) {
    if (!isFunc[8][i]) setFunc(8, i, false);
    if (!isFunc[i][8]) setFunc(i, 8, false);
  }
  setFunc(n - 8, 8, true);

  // Place data bits in zig-zag right-to-left 2-column bands
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = n - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (isFunc[r][c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          dark = ((codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        grid[r][c] = dark;
      }
    }
    upward = !upward;
  }

  // Evaluate mask patterns 0..7 and pick lowest dark-balance/run penalty
  const maskPredicates: Array<(r: number, c: number) => boolean> = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  let bestMask = 0;
  let bestPenalty = Infinity;
  let bestGrid = grid;

  for (let m = 0; m < 8; m++) {
    const candidate = grid.map((row, r) =>
      row.map((val, c) => (isFunc[r][c] ? val : maskPredicates[m](r, c) ? !val : val))
    );
    const fmt = FORMAT_INFO_L[m];
    const fmtBit = (i: number) => ((fmt >> i) & 1) === 1;
    // Place 15 format bits (MSB=14 at top-left, LSB=0 near bottom-left/top-right)
    for (let i = 0; i <= 5; i++) candidate[8][i] = fmtBit(14 - i);
    candidate[8][7] = fmtBit(8);
    candidate[8][8] = fmtBit(7);
    candidate[7][8] = fmtBit(6);
    for (let i = 0; i <= 5; i++) candidate[5 - i][8] = fmtBit(5 - i);
    for (let i = 0; i <= 7; i++) candidate[8][n - 1 - i] = fmtBit(i);
    for (let i = 0; i <= 6; i++) candidate[n - 1 - i][8] = fmtBit(14 - i);

    let penalty = 0;
    let darkCount = 0;
    for (let r = 0; r < n; r++) {
      let run = 1;
      for (let c = 0; c < n; c++) {
        if (candidate[r][c]) darkCount++;
        if (c > 0) {
          if (candidate[r][c] === candidate[r][c - 1]) run++;
          else {
            if (run >= 5) penalty += 3 + (run - 5);
            run = 1;
          }
        }
      }
      if (run >= 5) penalty += 3 + (run - 5);
    }
    const darkRatio = Math.abs((darkCount * 100) / (n * n) - 50);
    penalty += Math.floor(darkRatio / 5) * 10;

    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = m;
      bestGrid = candidate;
    }
  }

  void bestMask;
  return bestGrid;
}

/**
 * Generates a crisp, scannable inline SVG QR code for any URL (<= 134 chars).
 */
export function generateQrSvg(text: string, pixelSize = 156): string {
  const safeText = (text || 'http://localhost:8080').trim().slice(0, 134);
  const matrix = buildQrMatrix(safeText);
  const n = matrix.length;
  const quiet = 3;
  const total = n + quiet * 2;

  const rects: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        rects.push(`<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1"/>`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges" role="img" aria-label="QR Code for ${safeText.replace(/"/g, '')}"><rect width="${total}" height="${total}" fill="#ffffff" rx="2"/><g fill="#0b0f19">${rects.join('')}</g></svg>`;
}
