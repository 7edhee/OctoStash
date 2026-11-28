const MAGIC_HEADER = new TextEncoder().encode('OCTOSTASH');
const LEGACY_MAGIC_HEADER = new TextEncoder().encode('GITVAULT');
const FORMAT_VERSION = 1;
const PBKDF2_ITERATIONS = 250_000;

export interface VaultEnvelopeMeta {
  name: string;
  mimeType: string;
  size: number;
  salt: string;
  iv: string;
  iterations: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    {name: 'AES-GCM', length: 256},
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptFileForVault(file: File, passphrase: string): Promise<Blob> {
  if (!passphrase || passphrase.length < 4) {
    throw new Error('Passphrase must be at least 4 characters.');
  }

  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);

  const plainBuffer = await file.arrayBuffer();
  const cipherBuffer = await window.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
    },
    key,
    plainBuffer,
  );

  const meta: VaultEnvelopeMeta = {
    name: file.name,
    mimeType: file.type || inferMimeType(file.name),
    size: file.size,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    iterations: PBKDF2_ITERATIONS,
  };

  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
  const headerPrefix = new Uint8Array(MAGIC_HEADER.length + 2 + 4);
  headerPrefix.set(MAGIC_HEADER, 0);
  const view = new DataView(headerPrefix.buffer);
  view.setUint16(MAGIC_HEADER.length, FORMAT_VERSION, false);
  view.setUint32(MAGIC_HEADER.length + 2, metaBytes.length, false);

  return new Blob([headerPrefix, metaBytes, cipherBuffer], {
    type: 'application/octet-stream',
  });
}

export function parseVaultEnvelopeHeader(buffer: ArrayBuffer): {
  meta: VaultEnvelopeMeta;
  cipherBytes: Uint8Array;
} {
  const bytes = new Uint8Array(buffer);
  const matchesHeader = (header: Uint8Array): boolean => {
    if (bytes.length < header.length + 2 + 4) return false;
    for (let i = 0; i < header.length; i++) {
      if (bytes[i] !== header[i]) return false;
    }
    return true;
  };

  const activeHeader = matchesHeader(MAGIC_HEADER)
    ? MAGIC_HEADER
    : matchesHeader(LEGACY_MAGIC_HEADER)
      ? LEGACY_MAGIC_HEADER
      : null;

  if (!activeHeader) {
    throw new Error('Invalid OctoStash file signature.');
  }

  const minHeader = activeHeader.length + 2 + 4;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(activeHeader.length, false);
  if (version !== FORMAT_VERSION) {
    throw new Error(`Unsupported OctoStash version (${version}).`);
  }

  const metaLen = view.getUint32(activeHeader.length + 2, false);
  const metaStart = minHeader;
  const metaEnd = metaStart + metaLen;
  if (metaLen === 0 || metaEnd > bytes.length) {
    throw new Error('Corrupted OctoStash metadata header.');
  }

  const metaJson = new TextDecoder().decode(bytes.subarray(metaStart, metaEnd));
  const meta = JSON.parse(metaJson) as VaultEnvelopeMeta;
  const cipherBytes = bytes.subarray(metaEnd);
  return {meta, cipherBytes};
}

export async function decryptVaultBytes(
  buffer: ArrayBuffer,
  passphrase: string,
): Promise<{
  bytes: Uint8Array;
  meta: VaultEnvelopeMeta;
}> {
  const {meta, cipherBytes} = parseVaultEnvelopeHeader(buffer);
  const salt = base64ToBytes(meta.salt);
  const iv = base64ToBytes(meta.iv);
  const iterations = meta.iterations || PBKDF2_ITERATIONS;

  const key = await deriveAesKey(passphrase, salt, iterations);

  try {
    const plainBuffer = await window.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
      },
      key,
      toArrayBuffer(cipherBytes),
    );

    return {
      bytes: new Uint8Array(plainBuffer),
      meta,
    };
  } catch {
    throw new Error('Incorrect vault passphrase. Unable to decrypt file.');
  }
}

export function inferMimeType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (
    lower.endsWith('.txt') ||
    lower.endsWith('.md') ||
    lower.endsWith('.log') ||
    lower.endsWith('.ts') ||
    lower.endsWith('.tsx') ||
    lower.endsWith('.js') ||
    lower.endsWith('.jsx') ||
    lower.endsWith('.py') ||
    lower.endsWith('.css') ||
    lower.endsWith('.yaml') ||
    lower.endsWith('.yml') ||
    lower.endsWith('.xml') ||
    lower.endsWith('.env')
  ) {
    return 'text/plain';
  }
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.csv')) return 'text/csv';
  return 'application/octet-stream';
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, i);
  return `${val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}
