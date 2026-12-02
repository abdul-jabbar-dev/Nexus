/**
 * LAN transport for NEXUS — REST for commands/status, WebSocket for live push.
 *
 * Security & contract note: Requests require a verified LAN + HMAC contract
 * (src/protocol/firmwareContract.ts). This module refuses to send unverified
 * "UNSIGNED" headers in production code.
 */
import {
  CommandEnvelope,
  EventEnvelope,
  REQUEST_TIMEOUT_MS,
  ResponseEnvelope,
} from '../protocol/envelope';
import {
  FIRMWARE_CONTRACT,
  isHmacContractVerified,
  isLanContractVerified,
} from '../protocol/firmwareContract';
import {
  isValidEventEnvelope,
  isValidResponseEnvelope,
  validateLanBaseUrl,
} from '../protocol/validators';

export interface LanCredentials {
  baseUrl: string;
  deviceToken: string;
  signingKey: string;
}

type EventListener = (evt: EventEnvelope) => void;
type CloseListener = () => void;

export class LanTransportError extends Error {
  constructor(
    public readonly code:
      | 'CONTRACT_BLOCKED'
      | 'LAN_UNREACHABLE'
      | 'AUTH_FAILED'
      | 'REQUEST_TIMEOUT'
      | 'INVALID_RESPONSE',
    message: string,
  ) {
    super(message);
    this.name = 'LanTransportError';
  }
}

export class LanTransport {
  private ws: WebSocket | null = null;
  private eventListeners = new Set<EventListener>();
  private closeListeners = new Set<CloseListener>();
  private creds: LanCredentials | null = null;

  configure(creds: LanCredentials): void {
    const normalizedOrigin = validateLanBaseUrl(creds.baseUrl);
    this.creds = { ...creds, baseUrl: normalizedOrigin };
  }

  clearConfiguration(): void {
    this.disconnectEvents();
    this.creds = null;
  }

  get isConfigured(): boolean {
    return this.creds !== null;
  }

  get baseUrl(): string | null {
    return this.creds?.baseUrl ?? null;
  }

  async verifyReachability(
    timeoutMs = REQUEST_TIMEOUT_MS.lan,
    expectedDeviceId?: string,
  ): Promise<boolean> {
    if (!this.creds) return false;
    if (!isLanContractVerified() || !FIRMWARE_CONTRACT.lan.healthPath) {
      throw new LanTransportError(
        'CONTRACT_BLOCKED',
        'LAN reachability check blocked: firmware LAN health endpoint is not yet verified.',
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.creds.baseUrl}${FIRMWARE_CONTRACT.lan.healthPath}`, {
        method: 'GET',
        signal: controller.signal,
      });
      if (!res.ok) return false;
      const health = (await res.json()) as unknown;
      return (
        typeof health === 'object' &&
        health !== null &&
        'ok' in health &&
        health.ok === true &&
        'deviceId' in health &&
        typeof health.deviceId === 'string' &&
        (!expectedDeviceId || health.deviceId === expectedDeviceId)
      );
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async send(
    cmd: CommandEnvelope,
    timeoutMs: number = REQUEST_TIMEOUT_MS.lan,
  ): Promise<ResponseEnvelope> {
    if (!this.creds) {
      throw new LanTransportError('LAN_UNREACHABLE', 'LAN: not configured');
    }
    if (!isLanContractVerified() || !isHmacContractVerified()) {
      throw new LanTransportError(
        'CONTRACT_BLOCKED',
        'LAN request blocked: firmware LAN API and HMAC signing specification are not yet verified.',
      );
    }

    const body = JSON.stringify(cmd);
    const { signature, timestamp, nonce } = await signRequest(
      'POST',
      FIRMWARE_CONTRACT.lan.commandPath,
      body,
      this.creds.signingKey,
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${this.creds.baseUrl}${FIRMWARE_CONTRACT.lan.commandPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.creds.deviceToken}`,
          'X-Nexus-Signature': signature,
          'X-Nexus-Timestamp': String(timestamp),
          'X-Nexus-Nonce': nonce,
        },
        body,
        signal: controller.signal,
      });

      if (res.status === 401 || res.status === 403) {
        throw new LanTransportError('AUTH_FAILED', `LAN authentication rejected (HTTP ${res.status})`);
      }
      if (!res.ok) {
        throw new LanTransportError('LAN_UNREACHABLE', `LAN HTTP ${res.status}`);
      }

      const json = (await res.json()) as unknown;
      if (!isValidResponseEnvelope(json)) {
        throw new LanTransportError('INVALID_RESPONSE', 'LAN: invalid response envelope');
      }
      return json;
    } catch (err) {
      if (err instanceof LanTransportError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new LanTransportError('REQUEST_TIMEOUT', `LAN command timed out: ${cmd.cmd}`);
      }
      throw new LanTransportError(
        'LAN_UNREACHABLE',
        err instanceof Error ? err.message : 'LAN request failed',
      );
    } finally {
      clearTimeout(timer);
    }
  }

  connectEvents(): void {
    if (
      !this.creds ||
      this.ws ||
      !isLanContractVerified() ||
      typeof WebSocket === 'undefined'
    ) {
      return;
    }
    const wsUrl = this.creds.baseUrl.replace(/^http/, 'ws') + FIRMWARE_CONTRACT.lan.wsPath;
    try {
      this.ws = new WebSocket(wsUrl);
    } catch {
      this.ws = null;
      return;
    }
    this.ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(String(msg.data)) as unknown;
        if (isValidEventEnvelope(parsed)) {
          this.eventListeners.forEach((l) => l(parsed));
        }
      } catch {
        // Ignore malformed frame.
      }
    };
    this.ws.onclose = () => {
      this.ws = null;
      this.closeListeners.forEach((l) => l());
    };
  }

  disconnectEvents(): void {
    this.ws?.close();
    this.ws = null;
  }

  onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onClose(listener: CloseListener): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }
}

async function signRequest(
  method: string,
  path: string,
  body: string,
  signingKey: string,
): Promise<{ signature: string; timestamp: number; nonce: string }> {
  if (!isHmacContractVerified()) {
    throw new LanTransportError(
      'CONTRACT_BLOCKED',
      'HMAC signing blocked until firmware canonicalization, algorithm, and encoding are verified.',
    );
  }
  if (!signingKey) {
    throw new LanTransportError('AUTH_FAILED', 'LAN signing key is missing.');
  }
  const timestamp = Date.now();
  const nonce = secureNonce();
  const canonical = `${method}\n${path}\n${body}\n${timestamp}\n${nonce}`;
  return {
    signature: hmacSha256Hex(signingKey, canonical),
    timestamp,
    nonce,
  };
}

function secureNonce(): string {
  const cryptoApi = globalThis.crypto as
    | { getRandomValues?: (values: Uint8Array) => Uint8Array }
    | undefined;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new LanTransportError('AUTH_FAILED', 'Secure random number generation is unavailable.');
  }
  const bytes = new Uint8Array(16);
  try {
    cryptoApi.getRandomValues(bytes);
  } catch {
    throw new LanTransportError('AUTH_FAILED', 'Secure random number generation failed.');
  }
  return bytesToHex(bytes);
}

export function hmacSha256Hex(key: string, message: string): string {
  const blockSize = 64;
  let keyBytes = utf8Bytes(key);
  if (keyBytes.length > blockSize) keyBytes = sha256(keyBytes);

  const innerPad = new Uint8Array(blockSize);
  const outerPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i += 1) {
    const byte = keyBytes[i] ?? 0;
    innerPad[i] = byte ^ 0x36;
    outerPad[i] = byte ^ 0x5c;
  }

  const inner = sha256(concatBytes(innerPad, utf8Bytes(message)));
  return bytesToHex(sha256(concatBytes(outerPad, inner)));
}

function utf8Bytes(value: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i += 1) {
    let codePoint = value.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < value.length) {
      const low = value.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (low - 0xdc00);
        i += 1;
      }
    }

    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function concatBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const combined = new Uint8Array(left.length + right.length);
  combined.set(left);
  combined.set(right, left.length);
  return combined;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function sha256(input: Uint8Array): Uint8Array {
  const constants = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const bitLength = input.length * 8;
  const paddedLength = Math.ceil((input.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(input);
  padded[input.length] = 0x80;
  const highBits = Math.floor(bitLength / 0x1_0000_0000);
  const lowBits = bitLength >>> 0;
  for (let i = 0; i < 4; i += 1) {
    padded[paddedLength - 8 + i] = (highBits >>> (24 - i * 8)) & 0xff;
    padded[paddedLength - 4 + i] = (lowBits >>> (24 - i * 8)) & 0xff;
  }

  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const words = new Uint32Array(64);
  const rotateRight = (value: number, bits: number) => (value >>> bits) | (value << (32 - bits));

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const at = offset + i * 4;
      words[i] =
        (padded[at] << 24) |
        (padded[at + 1] << 16) |
        (padded[at + 2] << 8) |
        padded[at + 3];
    }
    for (let i = 16; i < 64; i += 1) {
      const x = words[i - 15];
      const y = words[i - 2];
      const sigma0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
      const sigma1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
      words[i] = (words[i - 16] + sigma0 + words[i - 7] + sigma1) >>> 0;
    }

    let a = hash[0];
    let b = hash[1];
    let c = hash[2];
    let d = hash[3];
    let e = hash[4];
    let f = hash[5];
    let g = hash[6];
    let h = hash[7];

    for (let i = 0; i < 64; i += 1) {
      const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choice = (e & f) ^ (~e & g);
      const temp1 = (h + sum1 + choice + constants[i] + words[i]) >>> 0;
      const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (sum0 + majority) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }

  const result = new Uint8Array(32);
  hash.forEach((value, i) => {
    result[i * 4] = value >>> 24;
    result[i * 4 + 1] = value >>> 16;
    result[i * 4 + 2] = value >>> 8;
    result[i * 4 + 3] = value;
  });
  return result;
}
