import { createHash, timingSafeEqual } from 'node:crypto';
import * as zlib from 'node:zlib';

const MAGIC = Buffer.from('RDLT', 'ascii');
const FORMAT_VERSION = 1;
const HEADER_SIZE = 4 + 1 + 1 + 4 + 4 + 32 + 32; // 78 bytes
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB safety limit per file

const CODEC_RAW = 0;
const CODEC_ZSTD = 1;
const CODEC_BROTLI = 2;

const OP_COPY = 0x01;
const OP_ADD = 0x02;
const OP_DIFF = 0x03;

const WINDOW = 16;
const TABLE_BITS = 18;
const TABLE_SIZE = 1 << TABLE_BITS;
const TABLE_MASK = TABLE_SIZE - 1;
const MAX_CHAIN_PROBE = 16;
const MAX_DIFF_GAP = 24;

function sha256Raw(buf: Buffer): Buffer {
  return createHash('sha256').update(buf).digest();
}

function hasZstd(): boolean {
  return (
    typeof zlib.zstdCompressSync === 'function' &&
    typeof zlib.zstdDecompressSync === 'function'
  );
}

function compressStream(raw: Buffer): { codec: number; payload: Buffer } {
  if (raw.length === 0) {
    return { codec: CODEC_RAW, payload: raw };
  }
  if (hasZstd()) {
    const zstdLevel = zlib.constants.ZSTD_c_compressionLevel ?? 100;
    const compressed = zlib.zstdCompressSync(raw, {
      params: { [zstdLevel]: 15 },
    });
    if (compressed.length < raw.length) {
      return { codec: CODEC_ZSTD, payload: compressed };
    }
    return { codec: CODEC_RAW, payload: raw };
  }
  const compressed = zlib.brotliCompressSync(raw, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 6,
    },
  });
  if (compressed.length < raw.length) {
    return { codec: CODEC_BROTLI, payload: compressed };
  }
  return { codec: CODEC_RAW, payload: raw };
}

function decompressStream(codec: number, payload: Buffer, maxOutputLength: number): Buffer {
  if (codec === CODEC_RAW) {
    if (payload.length > maxOutputLength) {
      throw new Error('Delta payload exceeds maximum allowed expanded size.');
    }
    return payload;
  }
  if (codec === CODEC_ZSTD) {
    if (!hasZstd()) {
      throw new Error('Zstandard decompression is unavailable in this runtime.');
    }
    return zlib.zstdDecompressSync(payload, { maxOutputLength });
  }
  if (codec === CODEC_BROTLI) {
    return zlib.brotliDecompressSync(payload, { maxOutputLength });
  }
  throw new Error(`Unsupported binary delta codec ID: ${codec}`);
}

/**
 * Compresses a standalone blob using Zstandard (with Brotli fallback if unavailable).
 * Encoded with a 1-byte codec prefix so receivers can verify and decompress deterministically.
 */
export function compressPayloadZstd(buf: Buffer): Buffer {
  const { codec, payload } = compressStream(buf);
  const out = Buffer.allocUnsafe(1 + 4 + payload.length);
  out[0] = codec;
  out.writeUInt32BE(buf.length, 1);
  payload.copy(out, 5);
  return out;
}

/**
 * Decompresses a blob produced by compressPayloadZstd with strict size bounds.
 */
export function decompressPayloadZstd(encoded: Buffer, maxExpectedSize = MAX_FILE_BYTES): Buffer {
  if (encoded.length < 5) {
    throw new Error('Compressed delta blob is truncated.');
  }
  const codec = encoded[0];
  const expectedLength = encoded.readUInt32BE(1);
  if (expectedLength > maxExpectedSize || expectedLength > MAX_FILE_BYTES) {
    throw new Error(`Compressed delta blob exceeds safety cap (${expectedLength} bytes).`);
  }
  const payload = encoded.subarray(5);
  const out = decompressStream(codec, payload, Math.max(16, expectedLength));
  if (out.length !== expectedLength) {
    throw new Error(
      `Compressed delta blob length mismatch (expected ${expectedLength}, got ${out.length}).`
    );
  }
  return out;
}

function writeVarint(chunks: Buffer[], value: number): void {
  let n = value >>> 0;
  const bytes: number[] = [];
  while (n >= 0x80) {
    bytes.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  bytes.push(n);
  chunks.push(Buffer.from(bytes));
}

function readVarint(buf: Buffer, offset: number): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length) {
    const byte = buf[pos++];
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: value >>> 0, next: pos };
    }
    shift += 7;
    if (shift > 35) {
      throw new Error('Malformed varint in binary delta stream.');
    }
  }
  throw new Error('Unexpected end of binary delta stream while reading varint.');
}

function hashWindow(buf: Buffer, pos: number): number {
  let h = 2166136261 >>> 0;
  const end = pos + WINDOW;
  for (let i = pos; i < end; i++) {
    h ^= buf[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h ^ (h >>> 16)) & TABLE_MASK;
}

function flushAdd(chunks: Buffer[], target: Buffer, start: number, end: number): void {
  const len = end - start;
  if (len <= 0) return;
  chunks.push(Buffer.from([OP_ADD]));
  writeVarint(chunks, len);
  chunks.push(target.subarray(start, end));
}

function flushCopy(chunks: Buffer[], oldOffset: number, len: number): void {
  if (len <= 0) return;
  chunks.push(Buffer.from([OP_COPY]));
  writeVarint(chunks, oldOffset);
  writeVarint(chunks, len);
}

function flushDiff(
  chunks: Buffer[],
  source: Buffer,
  target: Buffer,
  oldOffset: number,
  newOffset: number,
  len: number
): void {
  if (len <= 0) return;
  const residuals = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) {
    residuals[i] = (target[newOffset + i] - source[oldOffset + i]) & 0xff;
  }
  chunks.push(Buffer.from([OP_DIFF]));
  writeVarint(chunks, oldOffset);
  writeVarint(chunks, len);
  chunks.push(residuals);
}

/**
 * Generates a RESDELTA v1 binary patch transforming sourceBuf -> targetBuf.
 * Combines a fast typed-array rolling hash matcher with bsdiff-style residual DIFF
 * ops and Zstandard compression (with automatic Brotli fallback).
 */
export function createBinaryPatch(sourceBuf: Buffer, targetBuf: Buffer): Buffer {
  if (sourceBuf.length > MAX_FILE_BYTES || targetBuf.length > MAX_FILE_BYTES) {
    throw new Error('File exceeds maximum supported binary delta size (2 GiB).');
  }

  const sourceHash = sha256Raw(sourceBuf);
  const targetHash = sha256Raw(targetBuf);
  const chunks: Buffer[] = [];

  if (targetBuf.length === 0) {
    // No opcodes needed for empty output
  } else if (sourceBuf.length === targetBuf.length && sourceHash.equals(targetHash)) {
    flushCopy(chunks, 0, targetBuf.length);
  } else if (sourceBuf.length < WINDOW || targetBuf.length < WINDOW) {
    flushAdd(chunks, targetBuf, 0, targetBuf.length);
  } else {
    const stride = sourceBuf.length > 4_000_000 ? 4 : 1;
    const head = new Int32Array(TABLE_SIZE);
    head.fill(-1);
    const slotCount = Math.ceil((sourceBuf.length - WINDOW + 1) / stride);
    const prev = new Int32Array(slotCount);
    prev.fill(-1);

    for (let pos = 0, slot = 0; pos <= sourceBuf.length - WINDOW; pos += stride, slot++) {
      const h = hashWindow(sourceBuf, pos);
      prev[slot] = head[h];
      head[h] = pos;
    }

    let addStart = 0;
    let newPos = 0;
    let pendingCopy: { oldOff: number; newOff: number; len: number } | null = null;

    const emitPending = (): void => {
      if (pendingCopy) {
        flushCopy(chunks, pendingCopy.oldOff, pendingCopy.len);
        pendingCopy = null;
      }
    };

    const limit = targetBuf.length - WINDOW;
    while (newPos <= limit) {
      const h = hashWindow(targetBuf, newPos);
      let cand = head[h];
      let bestOld = -1;
      let bestLen = 0;
      let probes = 0;

      while (cand !== -1 && probes < MAX_CHAIN_PROBE) {
        // Quick byte check before scanning full window
        if (
          sourceBuf[cand] === targetBuf[newPos] &&
          sourceBuf[cand + WINDOW - 1] === targetBuf[newPos + WINDOW - 1]
        ) {
          let len = 0;
          const maxLen = Math.min(sourceBuf.length - cand, targetBuf.length - newPos);
          while (len < maxLen && sourceBuf[cand + len] === targetBuf[newPos + len]) {
            len++;
          }
          if (len > bestLen) {
            bestLen = len;
            bestOld = cand;
            if (len >= 256) break;
          }
        }
        const slot = Math.floor(cand / stride);
        cand = slot >= 0 && slot < slotCount ? prev[slot] : -1;
        probes++;
      }

      if (bestLen >= WINDOW) {
        // Extend backwards into any preceding literal region
        let back = 0;
        while (
          bestOld - back > 0 &&
          newPos - back > addStart &&
          sourceBuf[bestOld - back - 1] === targetBuf[newPos - back - 1]
        ) {
          back++;
        }
        const matchOld = bestOld - back;
        const matchNew = newPos - back;
        const matchLen = bestLen + back;

        // Check if this match stays aligned with the previous copy across a small changed gap (bsdiff residual DIFF)
        if (
          pendingCopy &&
          matchNew - (pendingCopy.newOff + pendingCopy.len) <= MAX_DIFF_GAP &&
          matchNew >= pendingCopy.newOff + pendingCopy.len &&
          matchOld - matchNew === pendingCopy.oldOff - pendingCopy.newOff
        ) {
          const gapStartNew = pendingCopy.newOff + pendingCopy.len;
          const gapLen = matchNew - gapStartNew;
          if (gapLen === 0) {
            pendingCopy.len += matchLen;
          } else {
            flushCopy(chunks, pendingCopy.oldOff, pendingCopy.len);
            const gapOld = pendingCopy.oldOff + pendingCopy.len;
            flushDiff(chunks, sourceBuf, targetBuf, gapOld, gapStartNew, gapLen);
            pendingCopy = { oldOff: matchOld, newOff: matchNew, len: matchLen };
          }
          addStart = matchNew + matchLen;
          newPos = addStart;
          continue;
        }

        if (matchNew > addStart) {
          // If no pending copy, see if a short residual edit matches directly ahead of the previous block
          emitPending();
          flushAdd(chunks, targetBuf, addStart, matchNew);
        } else if (pendingCopy) {
          emitPending();
        }

        pendingCopy = { oldOff: matchOld, newOff: matchNew, len: matchLen };
        addStart = matchNew + matchLen;
        newPos = addStart;
      } else {
        // Flush pending copy once the unmatched gap grows past residual merge distance
        if (pendingCopy && newPos - (pendingCopy.newOff + pendingCopy.len) > MAX_DIFF_GAP) {
          emitPending();
        }
        newPos++;
      }
    }

    if (pendingCopy) {
      // Absorb trailing tiny residual edit if aligned with source tail
      const tailStartNew = pendingCopy.newOff + pendingCopy.len;
      const tailOldStart = pendingCopy.oldOff + pendingCopy.len;
      const remaining = targetBuf.length - tailStartNew;
      if (
        remaining > 0 &&
        remaining <= MAX_DIFF_GAP &&
        tailOldStart + remaining <= sourceBuf.length
      ) {
        flushCopy(chunks, pendingCopy.oldOff, pendingCopy.len);
        flushDiff(chunks, sourceBuf, targetBuf, tailOldStart, tailStartNew, remaining);
        addStart = targetBuf.length;
      } else {
        emitPending();
      }
    }

    if (addStart < targetBuf.length) {
      flushAdd(chunks, targetBuf, addStart, targetBuf.length);
    }
  }

  const rawOps = Buffer.concat(chunks);
  const { codec, payload } = compressStream(rawOps);
  const header = Buffer.allocUnsafe(HEADER_SIZE);
  MAGIC.copy(header, 0);
  header[4] = FORMAT_VERSION;
  header[5] = codec;
  header.writeUInt32BE(sourceBuf.length, 6);
  header.writeUInt32BE(targetBuf.length, 10);
  sourceHash.copy(header, 14);
  targetHash.copy(header, 46);
  return Buffer.concat([header, payload]);
}

/**
 * Applies a RESDELTA v1 patch to sourceBuf with strict pre- and post-patch
 * SHA-256 verification and full instruction bounds checks.
 */
export function applyBinaryPatch(sourceBuf: Buffer, patchBuf: Buffer): Buffer {
  if (patchBuf.length < HEADER_SIZE) {
    throw new Error('Binary patch is truncated or missing RESDELTA header.');
  }
  if (!patchBuf.subarray(0, 4).equals(MAGIC)) {
    throw new Error('Invalid binary patch magic (expected RDLT).');
  }
  const version = patchBuf[4];
  if (version !== FORMAT_VERSION) {
    throw new Error(`Unsupported RESDELTA patch version: ${version}`);
  }
  const codec = patchBuf[5];
  const expectedSourceSize = patchBuf.readUInt32BE(6);
  const expectedTargetSize = patchBuf.readUInt32BE(10);
  const expectedSourceHash = patchBuf.subarray(14, 46);
  const expectedTargetHash = patchBuf.subarray(46, 78);

  if (expectedSourceSize > MAX_FILE_BYTES || expectedTargetSize > MAX_FILE_BYTES) {
    throw new Error('Binary patch declares size exceeding safety limit.');
  }
  if (sourceBuf.length !== expectedSourceSize) {
    throw new Error(
      `Source file size mismatch (expected ${expectedSourceSize} bytes, got ${sourceBuf.length} bytes).`
    );
  }
  const actualSourceHash = sha256Raw(sourceBuf);
  if (!timingSafeEqual(actualSourceHash, expectedSourceHash)) {
    throw new Error('Source file SHA-256 does not match patch precondition.');
  }

  // Conservative upper bound on expanded opcode stream size
  const maxOpsSize = Math.min(MAX_FILE_BYTES, Math.max(4096, expectedTargetSize * 2 + 65536));
  const ops = decompressStream(codec, patchBuf.subarray(HEADER_SIZE), maxOpsSize);

  const out = Buffer.allocUnsafe(expectedTargetSize);
  let pos = 0;
  let outPos = 0;

  while (pos < ops.length) {
    const op = ops[pos++];
    if (op === OP_COPY) {
      const oldOffRes = readVarint(ops, pos);
      const lenRes = readVarint(ops, oldOffRes.next);
      pos = lenRes.next;
      const oldOff = oldOffRes.value;
      const len = lenRes.value;
      if (oldOff + len > sourceBuf.length || outPos + len > expectedTargetSize) {
        throw new Error('RESDELTA COPY instruction out of bounds.');
      }
      sourceBuf.copy(out, outPos, oldOff, oldOff + len);
      outPos += len;
    } else if (op === OP_ADD) {
      const lenRes = readVarint(ops, pos);
      pos = lenRes.next;
      const len = lenRes.value;
      if (pos + len > ops.length || outPos + len > expectedTargetSize) {
        throw new Error('RESDELTA ADD instruction out of bounds.');
      }
      ops.copy(out, outPos, pos, pos + len);
      pos += len;
      outPos += len;
    } else if (op === OP_DIFF) {
      const oldOffRes = readVarint(ops, pos);
      const lenRes = readVarint(ops, oldOffRes.next);
      pos = lenRes.next;
      const oldOff = oldOffRes.value;
      const len = lenRes.value;
      if (
        oldOff + len > sourceBuf.length ||
        pos + len > ops.length ||
        outPos + len > expectedTargetSize
      ) {
        throw new Error('RESDELTA DIFF instruction out of bounds.');
      }
      for (let i = 0; i < len; i++) {
        out[outPos + i] = (sourceBuf[oldOff + i] + ops[pos + i]) & 0xff;
      }
      pos += len;
      outPos += len;
    } else {
      throw new Error(`Unknown RESDELTA opcode: 0x${op.toString(16)}`);
    }
  }

  if (outPos !== expectedTargetSize) {
    throw new Error(
      `Patched output size mismatch (expected ${expectedTargetSize} bytes, wrote ${outPos} bytes).`
    );
  }
  const actualTargetHash = sha256Raw(out);
  if (!timingSafeEqual(actualTargetHash, expectedTargetHash)) {
    throw new Error('Patched output SHA-256 verification failed.');
  }

  return out;
}
