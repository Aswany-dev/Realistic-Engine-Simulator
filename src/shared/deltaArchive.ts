import { createHash, timingSafeEqual } from 'node:crypto';
import type { DeltaPatchEntry, ModuleCategory } from './deltaTypes';
import { validateRelativeInstallPath } from './updateSecurity';

const ARCHIVE_MAGIC = Buffer.from('RSPK', 'ascii');
const ARCHIVE_VERSION = 1;
const ARCHIVE_PREFIX_SIZE = 4 + 1 + 4; // magic + version + uint32BE headerLen
const MAX_HEADER_BYTES = 16 * 1024 * 1024; // 16 MiB

export interface DeltaArchiveHeader {
  schemaVersion: 1;
  kind: 'delta' | 'layer';
  fromVersion?: string;
  toVersion: string;
  entries: DeltaPatchEntry[];
}

export interface ParsedDeltaArchive {
  header: DeltaArchiveHeader;
  payloadBaseOffset: number;
  getEntryPayload: (entry: DeltaPatchEntry) => Buffer;
}

export function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex').toLowerCase();
}

function safeHexEqual(a: string, b: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  const bufA = Buffer.from(a.toLowerCase(), 'hex');
  const bufB = Buffer.from(b.toLowerCase(), 'hex');
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * Classifies an unpacked application file into a logical modular update category.
 */
export function classifyFileCategory(posixRelPath: string): ModuleCategory {
  const p = posixRelPath.replace(/\\/g, '/').toLowerCase();

  if (p.startsWith('resources/updater/')) return 'updater';
  if (p.startsWith('resources/app/dist-electron/')) return 'electron-main';
  if (p.startsWith('resources/app/dist/worklets/')) return 'dsp-worklet';
  if (p.startsWith('resources/app/dist/audio-library/')) return 'audio-library';
  if (p.startsWith('resources/app/dist/config/')) return 'engine-configs';
  if (p.startsWith('resources/app/dist/assets/engine-configs')) return 'engine-configs';
  if (p.startsWith('resources/app/dist/assets/vendor-')) return 'ui-vendor';
  if (p.startsWith('resources/app/dist/')) return 'ui-bundle';
  if (p === 'resources/app/package.json') return 'metadata';
  return 'runtime';
}

export function formatModuleCategoryLabel(category: ModuleCategory): string {
  switch (category) {
    case 'dsp-worklet':
      return 'Audio Engine (DSP)';
    case 'ui-bundle':
      return 'Dashboard UI';
    case 'ui-vendor':
      return 'UI Runtime';
    case 'engine-configs':
      return 'Engine Configs';
    case 'audio-library':
      return 'Audio Library';
    case 'electron-main':
      return 'Desktop Shell';
    case 'updater':
      return 'Updater';
    case 'metadata':
      return 'Metadata';
    case 'runtime':
    default:
      return 'Core Runtime';
  }
}

/**
 * Packs a delta or app-layer archive ("RSPK" v1) with validated relative paths and
 * per-entry SHA-256 payload hashes.
 */
export function packDeltaArchive(header: DeltaArchiveHeader, payloads: Buffer[]): Buffer {
  if (header.entries.length !== payloads.length) {
    throw new Error('Archive entry count must match payload buffer count.');
  }

  let runningOffset = 0;
  const finalizedEntries: DeltaPatchEntry[] = header.entries.map((entry, idx) => {
    const cleanPath = validateRelativeInstallPath(entry.path);
    if (!cleanPath) {
      throw new Error(`Invalid archive relative path: ${entry.path}`);
    }
    const payload = payloads[idx];
    const finalized: DeltaPatchEntry = {
      ...entry,
      path: cleanPath,
      offset: runningOffset,
      length: payload.length,
      payloadSha256: payload.length > 0 ? sha256Hex(payload) : entry.payloadSha256,
    };
    runningOffset += payload.length;
    return finalized;
  });

  const finalHeader: DeltaArchiveHeader = {
    ...header,
    schemaVersion: 1,
    entries: finalizedEntries,
  };
  const headerBytes = Buffer.from(JSON.stringify(finalHeader), 'utf8');
  const prefix = Buffer.allocUnsafe(ARCHIVE_PREFIX_SIZE);
  ARCHIVE_MAGIC.copy(prefix, 0);
  prefix[4] = ARCHIVE_VERSION;
  prefix.writeUInt32BE(headerBytes.length, 5);

  return Buffer.concat([prefix, headerBytes, ...payloads]);
}

/**
 * Parses and validates an RSPK v1 archive buffer, rejecting invalid magic/version,
 * path traversal attempts, out-of-bounds slices, and payload SHA-256 mismatches.
 */
export function parseDeltaArchive(archiveBuf: Buffer): ParsedDeltaArchive {
  if (archiveBuf.length < ARCHIVE_PREFIX_SIZE) {
    throw new Error('Delta archive is truncated or missing RSPK header.');
  }
  if (!archiveBuf.subarray(0, 4).equals(ARCHIVE_MAGIC)) {
    throw new Error('Invalid delta archive magic (expected RSPK).');
  }
  const version = archiveBuf[4];
  if (version !== ARCHIVE_VERSION) {
    throw new Error(`Unsupported delta archive version: ${version}`);
  }
  const headerLen = archiveBuf.readUInt32BE(5);
  if (headerLen === 0 || headerLen > MAX_HEADER_BYTES) {
    throw new Error(`Invalid delta archive header size: ${headerLen}`);
  }
  const headerEnd = ARCHIVE_PREFIX_SIZE + headerLen;
  if (headerEnd > archiveBuf.length) {
    throw new Error('Delta archive header exceeds file bounds.');
  }

  let header: DeltaArchiveHeader;
  try {
    header = JSON.parse(archiveBuf.subarray(ARCHIVE_PREFIX_SIZE, headerEnd).toString('utf8')) as DeltaArchiveHeader;
  } catch {
    throw new Error('Delta archive header JSON is malformed.');
  }

  if (!header || header.schemaVersion !== 1 || !Array.isArray(header.entries)) {
    throw new Error('Delta archive header schema is invalid.');
  }

  const payloadSectionLen = archiveBuf.length - headerEnd;
  const validatedEntries: DeltaPatchEntry[] = [];

  for (const entry of header.entries) {
    const cleanPath = validateRelativeInstallPath(entry.path);
    if (!cleanPath) {
      throw new Error(`Blocked unsafe path in delta archive: ${entry.path}`);
    }
    if (
      !Number.isInteger(entry.offset) ||
      !Number.isInteger(entry.length) ||
      entry.offset < 0 ||
      entry.length < 0 ||
      entry.offset + entry.length > payloadSectionLen
    ) {
      throw new Error(`Delta archive entry "${cleanPath}" has out-of-bounds payload slice.`);
    }
    if (entry.length > 0 && entry.payloadSha256) {
      const slice = archiveBuf.subarray(headerEnd + entry.offset, headerEnd + entry.offset + entry.length);
      if (!safeHexEqual(sha256Hex(slice), entry.payloadSha256)) {
        throw new Error(`Delta archive payload checksum mismatch for "${cleanPath}".`);
      }
    }
    validatedEntries.push({ ...entry, path: cleanPath });
  }

  const finalHeader: DeltaArchiveHeader = {
    ...header,
    entries: validatedEntries,
  };

  return {
    header: finalHeader,
    payloadBaseOffset: headerEnd,
    getEntryPayload: (entry: DeltaPatchEntry): Buffer => {
      if (entry.length === 0) return Buffer.alloc(0);
      return archiveBuf.subarray(headerEnd + entry.offset, headerEnd + entry.offset + entry.length);
    },
  };
}
