'use strict';

const assert = require('assert');
const totp = require('../totpSecurity');

// ── Minimal ISO/IEC 18004 EC-L decoder to verify generated matrices end-to-end ──
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function initGf() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function checkRsSyndromes(block, ecLen) {
  for (let i = 0; i < ecLen; i++) {
    const root = GF_EXP[i];
    let val = 0;
    for (let j = 0; j < block.length; j++) {
      val = gfMul(val, root) ^ block[j];
    }
    if (val !== 0) return false;
  }
  return true;
}

const VER_L = {
  1:  [26,   7,  1, 19,  0, 0],
  2:  [44,   10, 1, 34,  0, 0],
  3:  [70,   15, 1, 55,  0, 0],
  4:  [100,  20, 1, 80,  0, 0],
  5:  [134,  26, 1, 108, 0, 0],
  6:  [172,  18, 2, 68,  0, 0],
  7:  [196,  20, 2, 78,  0, 0],
  8:  [242,  24, 2, 97,  0, 0],
  9:  [292,  30, 2, 116, 0, 0],
  10: [346,  18, 2, 68,  2, 69],
  11: [404,  20, 4, 81,  0, 0],
  12: [466,  24, 2, 92,  2, 93],
  13: [532,  26, 4, 107, 0, 0],
  14: [581,  30, 3, 115, 1, 116],
  15: [655,  22, 5, 87,  1, 88],
  16: [733,  24, 5, 98,  1, 99],
  17: [815,  28, 1, 107, 5, 108],
  18: [901,  30, 5, 120, 1, 121],
  19: [991,  28, 3, 113, 4, 114],
  20: [1085, 28, 3, 107, 5, 108]
};

const ALIGN_POS = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34],
  7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
  11: [6, 30, 54], 12: [6, 32, 58], 13: [6, 34, 62], 14: [6, 26, 46, 66],
  15: [6, 26, 48, 70], 16: [6, 26, 50, 74], 17: [6, 30, 54, 78],
  18: [6, 30, 56, 82], 19: [6, 30, 58, 86], 20: [6, 34, 62, 90]
};

function bch18(ver) {
  let rem = ver << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (ver << 12) | rem;
}

function decodeQrMatrix(mat) {
  const size = mat.length;
  const ver = (size - 17) / 4;
  assert.ok(Number.isInteger(ver) && ver >= 1 && ver <= 20, `Invalid version from size ${size}`);

  // Dark module
  assert.strictEqual(mat[size - 8][8], 1, `v${ver}: dark module missing`);

  // Both copies of format info (EC L, Mask 0 -> 0x77c4)
  let fmt1 = 0;
  for (let i = 0; i < 6; i++) fmt1 = (fmt1 << 1) | mat[8][i];
  fmt1 = (fmt1 << 1) | mat[8][7];
  fmt1 = (fmt1 << 1) | mat[8][8];
  fmt1 = (fmt1 << 1) | mat[7][8];
  for (let i = 9; i < 15; i++) fmt1 = (fmt1 << 1) | mat[14 - i][8];
  assert.strictEqual(fmt1, 0x77c4, `v${ver}: top-left format info mismatch`);

  let fmt2 = 0;
  for (let i = 0; i < 7; i++) fmt2 = (fmt2 << 1) | mat[size - 1 - i][8];
  for (let i = 0; i < 8; i++) fmt2 = (fmt2 << 1) | mat[8][size - 8 + i];
  assert.strictEqual(fmt2, 0x77c4, `v${ver}: split format info mismatch`);

  // Version info for >= 7 (both copies)
  if (ver >= 7) {
    const expected = bch18(ver);
    let vi1 = 0, vi2 = 0;
    for (let i = 17; i >= 0; i--) {
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      vi1 = (vi1 << 1) | mat[r][c];
      vi2 = (vi2 << 1) | mat[c][r];
    }
    assert.strictEqual(vi1, expected, `v${ver}: top-right version info mismatch`);
    assert.strictEqual(vi2, expected, `v${ver}: bottom-left version info mismatch`);
  }

  // Reserve functional modules
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));
  const markFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++)
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr, c = c0 + dc;
        if (r >= 0 && c >= 0 && r < size && c < size) reserved[r][c] = true;
      }
  };
  markFinder(0, 0); markFinder(0, size - 7); markFinder(size - 7, 0);
  for (const r0 of ALIGN_POS[ver]) {
    for (const c0 of ALIGN_POS[ver]) {
      if ((r0 < 9 && c0 < 9) || (r0 < 9 && c0 > size - 9) || (r0 > size - 9 && c0 < 9)) continue;
      for (let dr = -2; dr <= 2; dr++)
        for (let dc = -2; dc <= 2; dc++) reserved[r0 + dr][c0 + dc] = true;
    }
  }
  for (let i = 8; i < size - 8; i++) { reserved[6][i] = true; reserved[i][6] = true; }
  reserved[size - 8][8] = true;
  for (let i = 0; i < 9; i++) { reserved[8][i] = true; reserved[i][8] = true; }
  for (let i = size - 8; i < size; i++) { reserved[8][i] = true; reserved[i][8] = true; }
  if (ver >= 7) {
    for (let i = 0; i < 18; i++) {
      const r = Math.floor(i / 3), c = size - 11 + (i % 3);
      reserved[r][c] = true; reserved[c][r] = true;
    }
  }

  // Read bits with mask 0 inverted
  const bits = [];
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let rowStep = 0; rowStep < size; rowStep++) {
      const r = upward ? size - 1 - rowStep : rowStep;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        const mask = ((r + c) % 2 === 0) ? 1 : 0;
        bits.push(mat[r][c] ^ mask);
      }
    }
    upward = !upward;
  }

  const [totalCw, ecPerBlock, g1b, g1d, g2b, g2d] = VER_L[ver];
  const codewords = [];
  for (let i = 0; i < totalCw; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
    codewords.push(b);
  }

  // De-interleave data and EC blocks
  const blockCount = g1b + g2b;
  const dataLens = [...Array(g1b).fill(g1d), ...Array(g2b).fill(g2d)];
  const dataBlocks = dataLens.map(() => []);
  const ecBlocks = dataLens.map(() => []);

  let idx = 0;
  const maxDataLen = Math.max(...dataLens);
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < blockCount; b++) {
      if (i < dataLens[b]) dataBlocks[b].push(codewords[idx++]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < blockCount; b++) {
      ecBlocks[b].push(codewords[idx++]);
    }
  }
  assert.strictEqual(idx, totalCw, `v${ver}: codeword count mismatch`);

  // Verify Reed-Solomon syndrome = 0 for every block
  for (let b = 0; b < blockCount; b++) {
    const full = dataBlocks[b].concat(ecBlocks[b]);
    assert.ok(checkRsSyndromes(full, ecPerBlock), `v${ver} block ${b}: RS syndrome non-zero!`);
  }

  // Flatten data bitstream and decode byte mode
  const dataBits = [];
  for (const blk of dataBlocks) {
    for (const cw of blk) {
      for (let i = 7; i >= 0; i--) dataBits.push((cw >>> i) & 1);
    }
  }
  let pos = 0;
  const readBits = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = (v << 1) | dataBits[pos++];
    return v;
  };
  assert.strictEqual(readBits(4), 0b0100, `v${ver}: expected byte mode`);
  const len = readBits(ver <= 9 ? 8 : 16);
  const out = Buffer.alloc(len);
  for (let i = 0; i < len; i++) out[i] = readBits(8);
  return { ver, text: out.toString('utf8') };
}

// ── 1. Test buildOtpAuthUri + full QR round-trip for realistic Arabic & extreme inputs ──
const secret = totp.generateTotpSecret(20);
const uriCases = [
  { issuer: 'AbuRamez Admin', accountName: 'admin' },
  { issuer: 'أبو رامز للإلكترونيات', accountName: 'أحمد محمد' },
  { issuer: 'شركة أبو رامز للأجهزة الكهربائية والإلكترونية', accountName: 'رامز طاطرا' },
  { issuer: 'مؤسسة أبو رامز للتجارة العامة والالكترونيات', accountName: 'مدير النظام' },
  { issuer: 'شركة طويلة جداً '.repeat(15), accountName: 'اسم مستخدم طويل جداً '.repeat(15) },
  { issuer: 'Store + Co & Sons: Main', accountName: 'user+1@example.com' },
  { issuer: '', accountName: '' }
];

for (const c of uriCases) {
  const uri = totp.buildOtpAuthUri({ secretBase32: secret, accountName: c.accountName, issuer: c.issuer });
  assert.ok(uri.startsWith('otpauth://totp/'), `Bad URI prefix: ${uri}`);
  assert.ok(!uri.includes('+'), `URI should use %20 instead of '+': ${uri}`);
  const parsed = new URL(uri);
  assert.strictEqual(parsed.searchParams.get('secret'), secret);
  assert.ok(parsed.searchParams.get('issuer').length > 0);

  const mat = totp.encodeQrMatrix(uri);
  const decoded = decodeQrMatrix(mat);
  assert.strictEqual(decoded.text, uri, `QR round-trip failed for issuer="${c.issuer}"`);

  const svg = totp.generateQrSvg(uri, { size: 220, margin: 3 });
  assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'));
}

// ── 2. Test every single QR version 1..20 exact capacity boundary ──
for (let v = 1; v <= 20; v++) {
  const [, , g1b, g1d, g2b, g2d] = VER_L[v];
  const totalData = g1b * g1d + g2b * g2d;
  const maxBytes = Math.floor((totalData * 8 - (4 + (v <= 9 ? 8 : 16))) / 8);
  const payload = 'A'.repeat(maxBytes - 3) + '123';
  const mat = totp.encodeQrMatrix(payload);
  const decoded = decodeQrMatrix(mat);
  assert.strictEqual(decoded.ver, v, `Expected version ${v} for ${maxBytes} bytes, got ${decoded.ver}`);
  assert.strictEqual(decoded.text, payload, `Round-trip failed for v${v}`);
}

// ── 3. Verify overflow (> 858 bytes) still throws cleanly ──
assert.throws(() => totp.encodeQrMatrix('X'.repeat(859)), /النص أطول من الحد المدعوم لتوليد رمز QR/);

// ── 4. Verify TOTP code generation & verification still work ──
const code = totp.generateTotpCode(secret, 1700000000000);
assert.strictEqual(code.length, 6);
assert.strictEqual(totp.verifyTotpCode(secret, code, { timeMs: 1700000000000 }).ok, true);

console.log('✅ All TOTP & QR v1-v20 round-trip tests passed!');
