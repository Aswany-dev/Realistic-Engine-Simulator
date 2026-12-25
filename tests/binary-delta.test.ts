import { describe, it, expect } from 'vitest';
import {
  applyBinaryPatch,
  compressPayloadZstd,
  createBinaryPatch,
  decompressPayloadZstd,
} from '../src/shared/binaryDelta';
import { packDeltaArchive, parseDeltaArchive, sha256Hex } from '../src/shared/deltaArchive';

describe('RESDELTA v1 Binary Delta Codec', () => {
  it('round-trips empty, tiny, identical, and completely different payloads', () => {
    const cases: Array<[Buffer, Buffer]> = [
      [Buffer.alloc(0), Buffer.alloc(0)],
      [Buffer.alloc(0), Buffer.from('hello world')],
      [Buffer.from('hello world'), Buffer.alloc(0)],
      [Buffer.from('abc'), Buffer.from('xyz')],
      [Buffer.from('identical-content-'.repeat(200)), Buffer.from('identical-content-'.repeat(200))],
      [Buffer.from('A'.repeat(4096)), Buffer.from('B'.repeat(4096))],
    ];

    for (const [src, dst] of cases) {
      const patch = createBinaryPatch(src, dst);
      const out = applyBinaryPatch(src, patch);
      expect(out.equals(dst)).toBe(true);
    }
  });

  it('produces tiny patches (>97% savings) for a 2 MB binary with 20 KB modified', () => {
    const size = 2 * 1024 * 1024;
    const src = Buffer.allocUnsafe(size);
    // Deterministic pseudo-random content simulating real compiled binary bytes
    let x = 0x12345678;
    for (let i = 0; i < size; i++) {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      src[i] = (x >>> 16) & 0xff;
    }

    const dst = Buffer.from(src);
    // Mutate 20 KB inside a middle slice + tweak a few scattered header bytes
    dst[12] = (dst[12] + 1) & 0xff;
    dst[512] = (dst[512] + 7) & 0xff;
    for (let i = 900_000; i < 920_000; i++) {
      dst[i] = (dst[i] ^ 0x5a) & 0xff;
    }

    const start = Date.now();
    const patch = createBinaryPatch(src, dst);
    const elapsedMs = Date.now() - start;

    expect(patch.length).toBeLessThan(60 * 1024);
    expect(elapsedMs).toBeLessThan(2000);

    const rebuilt = applyBinaryPatch(src, patch);
    expect(rebuilt.equals(dst)).toBe(true);
  });

  it('rejects wrong source hash, bad magic, truncated patch, and tampered payload', () => {
    const src = Buffer.from('original-engine-dsp-module-'.repeat(120));
    const dst = Buffer.from('updated-engine-dsp-module-'.repeat(120));
    const patch = createBinaryPatch(src, dst);

    const wrongSrc = Buffer.from(src);
    wrongSrc[0] ^= 0xff;
    expect(() => applyBinaryPatch(wrongSrc, patch)).toThrow(/SHA-256/);

    const badMagic = Buffer.from(patch);
    badMagic.write('NOPE', 0);
    expect(() => applyBinaryPatch(src, badMagic)).toThrow(/magic/i);

    expect(() => applyBinaryPatch(src, patch.subarray(0, 20))).toThrow(/truncated/i);

    const tampered = Buffer.from(patch);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => applyBinaryPatch(src, tampered)).toThrow();
  });

  it('round-trips standalone Zstandard/Brotli compressed blobs', () => {
    const raw = Buffer.from('{"engines": [1,2,3]}'.repeat(400), 'utf8');
    const packed = compressPayloadZstd(raw);
    expect(packed.length).toBeLessThan(raw.length / 4);
    const restored = decompressPayloadZstd(packed, raw.length + 1024);
    expect(restored.equals(raw)).toBe(true);
  });
});

describe('RSPK v1 Delta Archive Container', () => {
  it('packs, validates payload hashes, and extracts entries cleanly', () => {
    const p1 = compressPayloadZstd(Buffer.from('module-a-content'.repeat(50)));
    const p2 = Buffer.alloc(0);
    const archive = packDeltaArchive(
      {
        schemaVersion: 1,
        kind: 'delta',
        fromVersion: '1.2.0',
        toVersion: '1.2.1',
        entries: [
          {
            path: 'resources/app/dist/assets/dashboard.js',
            op: 'replace',
            category: 'ui-bundle',
            encoding: 'raw-zstd',
            targetSha256: sha256Hex(Buffer.from('module-a-content'.repeat(50))),
            targetSize: 800,
            offset: 0,
            length: p1.length,
          },
          {
            path: 'resources/app/dist/old.js',
            op: 'delete',
            category: 'ui-bundle',
            encoding: 'delete',
            offset: 0,
            length: 0,
          },
        ],
      },
      [p1, p2]
    );

    const parsed = parseDeltaArchive(archive);
    expect(parsed.header.entries).toHaveLength(2);
    expect(parsed.getEntryPayload(parsed.header.entries[0]).equals(p1)).toBe(true);
  });

  it('rejects path traversal, drive letters, and UNC paths inside archives', () => {
    const badPaths = ['../evil.exe', 'C:\\Windows\\System32\\cmd.exe', '\\\\server\\share\\x.dll'];
    for (const p of badPaths) {
      expect(() =>
        packDeltaArchive(
          {
            schemaVersion: 1,
            kind: 'delta',
            toVersion: '1.2.1',
            entries: [
              {
                path: p,
                op: 'add',
                category: 'metadata',
                encoding: 'raw-zstd',
                offset: 0,
                length: 0,
              },
            ],
          },
          [Buffer.alloc(0)]
        )
      ).toThrow(/Invalid archive relative path/);
    }
  });
});
