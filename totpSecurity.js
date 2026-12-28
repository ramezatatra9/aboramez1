'use strict';

/**
 * TOTP Security Module (RFC 6238 / RFC 4226 / RFC 4648)
 * - Google Authenticator / Authy / 1Password compatible
 * - AES-256-GCM encryption at rest for TOTP secrets (NEVER stored in plaintext!)
 * - Single-use SHA-256 hashed Recovery Codes
 * - Pure-JS offline SVG QR Code generator (zero CDN requests, secret never leaves server!)
 */

const crypto = require('crypto');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// ── Base32 (RFC 4648) ──
function base32Encode(buf) {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[\s\-=]+/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) throw new Error('رمز Base32 غير صالح');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

// ── TOTP Generation & Verification (RFC 6238, SHA-1, 6 digits, 30s) ──
function generateTotpSecret(bytes = 20) {
  return base32Encode(crypto.randomBytes(bytes));
}

function generateHotpCode(secretBase32, counter) {
  const key = base32Decode(secretBase32);
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(code % 1000000).padStart(6, '0');
}

function generateTotpCode(secretBase32, timeMs = Date.now(), stepSeconds = 30) {
  const counter = Math.floor(timeMs / 1000 / stepSeconds);
  return generateHotpCode(secretBase32, counter);
}

function timingSafeStrEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function verifyTotpCode(secretBase32, userCode, { timeMs = Date.now(), window = 1, stepSeconds = 30 } = {}) {
  const cleanCode = String(userCode || '').trim()
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) return { ok: false, step: null };

  const currentCounter = Math.floor(timeMs / 1000 / stepSeconds);
  for (let delta = -window; delta <= window; delta++) {
    const step = currentCounter + delta;
    if (step < 0) continue;
    const expected = generateHotpCode(secretBase32, step);
    if (timingSafeStrEqual(cleanCode, expected)) {
      return { ok: true, step };
    }
  }
  return { ok: false, step: null };
}

function truncateByEncodedBytes(str, maxEncodedBytes) {
  let out = '';
  let used = 0;
  for (const ch of String(str || '')) {
    const chBytes = Buffer.byteLength(encodeURIComponent(ch), 'utf8');
    if (used + chBytes > maxEncodedBytes) break;
    out += ch;
    used += chBytes;
  }
  return out.trim();
}

function buildOtpAuthUri({ secretBase32, accountName, issuer = 'AbuRamez Admin' }) {
  const rawIssuer = String(issuer || 'AbuRamez Admin').trim() || 'AbuRamez Admin';
  const rawAccount = String(accountName || 'user').trim() || 'user';
  // Arabic characters expand to 6 ASCII bytes each (%XX%YY) when percent-encoded.
  // Keep issuer only in the query param (RFC/Google Authenticator Key URI compliant),
  // omit default SHA1/6/30 params, and encode spaces as %20 instead of '+'.
  const cleanIssuer = truncateByEncodedBytes(rawIssuer, 240) || 'AbuRamez';
  const cleanAccount = truncateByEncodedBytes(rawAccount, 180) || 'user';
  const encodedAccount = encodeURIComponent(cleanAccount);
  const encodedSecret = encodeURIComponent(String(secretBase32 || '').trim());
  const encodedIssuer = encodeURIComponent(cleanIssuer);
  return `otpauth://totp/${encodedAccount}?secret=${encodedSecret}&issuer=${encodedIssuer}`;
}

// ── AES-256-GCM Secret Encryption at Rest ──
function deriveKey(masterKey) {
  return crypto.createHash('sha256').update('aboramez-totp-aes256:' + String(masterKey || ''), 'utf8').digest();
}

function encryptSecret(plainText, masterKey) {
  if (!plainText) return '';
  const key = deriveKey(masterKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

function decryptSecret(encryptedPayload, masterKey) {
  const raw = String(encryptedPayload || '');
  if (!raw.startsWith('enc:v1:')) {
    throw new Error('صيغة السر المشفّر غير صالحة');
  }
  const parts = raw.split(':');
  if (parts.length !== 5) throw new Error('بنية السر المشفّر تالفة');
  const iv = Buffer.from(parts[2], 'base64url');
  const tag = Buffer.from(parts[3], 'base64url');
  const data = Buffer.from(parts[4], 'base64url');
  const key = deriveKey(masterKey);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

// ── Recovery Codes (Single-use, SHA-256 hashed) ──
function normalizeRecoveryCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function hashRecoveryCode(code) {
  return crypto.createHash('sha256').update('aboramez-recovery:' + normalizeRecoveryCode(code), 'utf8').digest('hex');
}

function generateRecoveryCodes(count = 8) {
  const plain = [];
  const hashed = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase(); // 10 hex chars
    const formatted = `${raw.slice(0, 5)}-${raw.slice(5, 10)}`;
    plain.push(formatted);
    hashed.push({
      hash: hashRecoveryCode(formatted),
      usedAt: null
    });
  }
  return { plain, hashed };
}

function verifyAndConsumeRecoveryCode(candidate, hashedList = []) {
  const norm = normalizeRecoveryCode(candidate);
  if (norm.length < 8) return { ok: false, updatedList: hashedList };
  const candidateHash = hashRecoveryCode(norm);
  const list = Array.isArray(hashedList) ? hashedList.map(x => ({ ...x })) : [];
  let matchedIdx = -1;
  for (let i = 0; i < list.length; i++) {
    if (!list[i] || list[i].usedAt) continue;
    if (timingSafeStrEqual(candidateHash, list[i].hash)) {
      matchedIdx = i;
      break;
    }
  }
  if (matchedIdx === -1) return { ok: false, updatedList: list };
  list[matchedIdx].usedAt = new Date().toISOString();
  return { ok: true, updatedList: list };
}

// ── Pure-JS ISO/IEC 18004 QR Code SVG Generator (EC Level L, Byte mode, Versions 1..20) ──
// Compact, zero-dependency, completely offline (never sends otpauth:// secrets to third parties!)
const QR_GF_EXP = new Uint8Array(512);
const QR_GF_LOG = new Uint8Array(256);
(function initGf() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    QR_GF_EXP[i] = x;
    QR_GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) QR_GF_EXP[i] = QR_GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return QR_GF_EXP[QR_GF_LOG[a] + QR_GF_LOG[b]];
}

function rsGeneratorPoly(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = QR_GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return Array.from(res.slice(data.length));
}

// EC Level L specifications: [totalCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data]
const QR_VER_L = {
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

const QR_ALIGN_POS = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
  11: [6, 30, 54],
  12: [6, 32, 58],
  13: [6, 34, 62],
  14: [6, 26, 46, 66],
  15: [6, 26, 48, 70],
  16: [6, 26, 50, 74],
  17: [6, 30, 54, 78],
  18: [6, 30, 56, 82],
  19: [6, 30, 58, 86],
  20: [6, 34, 62, 90]
};

function computeQrVersionInfo(ver) {
  // 18-bit BCH(18,6) with generator polynomial x^12 + x^11 + x^10 + x^9 + x^8 + x^5 + x^2 + 1 (0x1f25)
  let rem = ver << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (ver << 12) | rem;
}

const QR_MAX_VERSION = 20;

function selectQrVersion(byteLen) {
  for (let v = 1; v <= QR_MAX_VERSION; v++) {
    const [, , g1b, g1d, g2b, g2d] = QR_VER_L[v];
    const totalData = g1b * g1d + g2b * g2d;
    const countBits = v <= 9 ? 8 : 16;
    const overheadBits = 4 + countBits;
    const maxBytes = Math.floor((totalData * 8 - overheadBits) / 8);
    if (byteLen <= maxBytes) return v;
  }
  throw new Error('النص أطول من الحد المدعوم لتوليد رمز QR');
}

function encodeQrMatrix(text) {
  const bytes = Buffer.from(String(text || ''), 'utf8');
  const ver = selectQrVersion(bytes.length);
  const [, ecPerBlock, g1b, g1d, g2b, g2d] = QR_VER_L[ver];
  const totalData = g1b * g1d + g2b * g2d;
  const countBits = ver <= 9 ? 8 : 16;

  // Build bitstream (byte mode = 0100)
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, countBits);
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
  const maxBits = totalData * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    dataCw.push(b);
  }
  const pads = [0xec, 0x11];
  let pIdx = 0;
  while (dataCw.length < totalData) {
    dataCw.push(pads[pIdx % 2]);
    pIdx++;
  }

  // Split into blocks & compute Reed-Solomon EC
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let b = 0; b < g1b; b++) {
    const blk = dataCw.slice(offset, offset + g1d);
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeEc(blk, ecPerBlock));
    offset += g1d;
  }
  for (let b = 0; b < g2b; b++) {
    const blk = dataCw.slice(offset, offset + g2d);
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeEc(blk, ecPerBlock));
    offset += g2d;
  }

  // Interleave
  const codewords = [];
  const maxDataLen = Math.max(g1d, g2d);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) codewords.push(blk[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const blk of ecBlocks) if (i < blk.length) codewords.push(blk[i]);
  }

  const size = ver * 4 + 17;
  const mat = Array.from({ length: size }, () => new Array(size).fill(null));
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));

  const setMod = (r, c, val, isFunc = true) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    mat[r][c] = val ? 1 : 0;
    if (isFunc) reserved[r][c] = true;
  };

  // Finder patterns + separators
  const placeFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        let dark = false;
        if (inOuter) {
          dark = dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
        }
        setMod(r, c, dark, true);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Alignment patterns
  const pos = QR_ALIGN_POS[ver] || [];
  for (let i = 0; i < pos.length; i++) {
    for (let j = 0; j < pos.length; j++) {
      const r0 = pos[i], c0 = pos[j];
      if ((r0 < 9 && c0 < 9) || (r0 < 9 && c0 > size - 9) || (r0 > size - 9 && c0 < 9)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setMod(r0 + dr, c0 + dc, dark, true);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    if (!reserved[6][i]) setMod(6, i, i % 2 === 0, true);
    if (!reserved[i][6]) setMod(i, 6, i % 2 === 0, true);
  }

  // Dark module
  setMod(size - 8, 8, true, true);

  // Reserve format info areas
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }
  for (let i = size - 8; i < size; i++) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }

  // Version info for >= 7
  if (ver >= 7) {
    const vInfo = computeQrVersionInfo(ver);
    for (let i = 0; i < 18; i++) {
      const bit = (vInfo >>> i) & 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setMod(r, c, bit === 1, true);
      setMod(c, r, bit === 1, true);
    }
  }

  // Place data bits with zig-zag scan
  const dataBits = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) dataBits.push((cw >>> i) & 1);
  }
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let rowStep = 0; rowStep < size; rowStep++) {
      const r = upward ? size - 1 - rowStep : rowStep;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        const bit = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
        mat[r][c] = bit;
      }
    }
    upward = !upward;
  }

  // Apply mask 0: (r + c) % 2 === 0 (clean & universally supported; compute format bits for EC L = 01, Mask 0 = 000 -> 0x77c4)
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!reserved[r][c] && ((r + c) % 2 === 0)) {
        mat[r][c] ^= 1;
      }
    }
  }

  // Format information for EC Level L (01) + Mask 0 (000) -> 15-bit BCH masked = 0b111011111000100 (0x77c4)
  const fmt = 0x77c4;
  for (let i = 0; i < 6; i++) mat[8][i] = (fmt >>> (14 - i)) & 1;
  mat[8][7] = (fmt >>> 8) & 1;
  mat[8][8] = (fmt >>> 7) & 1;
  mat[7][8] = (fmt >>> 6) & 1;
  for (let i = 9; i < 15; i++) mat[14 - i][8] = (fmt >>> (14 - i)) & 1;

  for (let i = 0; i < 7; i++) mat[size - 1 - i][8] = (fmt >>> (14 - i)) & 1;
  for (let i = 0; i < 8; i++) mat[8][size - 8 + i] = (fmt >>> (7 - i)) & 1;

  return mat;
}

function generateQrSvg(text, { size = 220, margin = 3 } = {}) {
  const mat = encodeQrMatrix(text);
  const dim = mat.length;
  const vb = dim + margin * 2;
  let path = '';
  for (let r = 0; r < dim; r++) {
    for (let c = 0; c < dim; c++) {
      if (mat[r][c] === 1) {
        path += `M${c + margin},${r + margin}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb} ${vb}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="Google Authenticator QR Code"><rect width="${vb}" height="${vb}" fill="#ffffff"/><path d="${path}" fill="#0f172a"/></svg>`;
}

module.exports = {
  base32Encode,
  base32Decode,
  generateTotpSecret,
  generateTotpCode,
  verifyTotpCode,
  buildOtpAuthUri,
  encryptSecret,
  decryptSecret,
  generateRecoveryCodes,
  hashRecoveryCode,
  verifyAndConsumeRecoveryCode,
  encodeQrMatrix,
  generateQrSvg
};
