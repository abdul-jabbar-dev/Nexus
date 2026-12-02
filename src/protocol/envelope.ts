/**
 * NEXUS device protocol v1 — transport-agnostic message envelope.
 * Same shape travels over BLE and the local HTTP/WebSocket API.
 * This is a PROPOSED contract: the firmware must implement a matching
 * dispatcher before any of this does anything on a real device.
 */

export const PROTOCOL_VERSION = 1;

export type ErrorCode =
  | 'E_BAD_REQUEST'
  | 'E_UNSUPPORTED'
  | 'E_BUSY'
  | 'E_AUTH'
  | 'E_RATE_LIMIT'
  | 'E_VERSION'
  | 'E_STORAGE'
  | 'E_INTERNAL';

export type CommandName =
  | 'device.info'
  | 'state.get'
  | 'expression.set'
  | 'personality.set'
  | 'preset.set'
  | 'message.send'
  | 'settings.set'
  | 'gesture.set'
  | 'music.control'
  | 'battery.get'
  | 'lan.credentials'
  | 'wifi.set'
  | 'wifi.status'
  | 'ota.status'
  | 'system.factory_reset';

export interface CommandEnvelope<P = unknown> {
  v: number;
  id: string;
  cmd: CommandName;
  p: P;
}

export interface ResponseEnvelopeOk<P = unknown> {
  v: number;
  id: string;
  ok: true;
  p: P;
}

export interface ResponseEnvelopeErr {
  v: number;
  id: string;
  ok: false;
  err: { code: ErrorCode; msg: string };
}

export type ResponseEnvelope<P = unknown> =
  | ResponseEnvelopeOk<P>
  | ResponseEnvelopeErr;

/** Robot-originated, unsolicited messages (touch events, state changes). */
export interface EventEnvelope<P = unknown> {
  v: number;
  id: string;
  event:
    | 'expression.changed'
    | 'personality.changed'
    | 'preset.changed'
    | 'touch'
    | 'gesture'
    | 'battery.changed'
    | 'wifi.changed';
  p: P;
}

export function generateUuidV4(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = globalThis.crypto as
    | { getRandomValues?: (arr: Uint8Array) => Uint8Array }
    | undefined;

  let randomValuesAvailable = false;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    try {
      cryptoObj.getRandomValues(bytes);
      randomValuesAvailable = true;
    } catch {
      randomValuesAvailable = false;
    }
  }

  if (!randomValuesAvailable) {
    let seed = Date.now();
    for (let i = 0; i < 16; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      bytes[i] = ((seed >>> 16) ^ Math.floor(Math.random() * 256)) & 0xff;
    }
  }

  // RFC-4122 version 4 & variant bits
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createCommand<P>(cmd: CommandName, payload: P): CommandEnvelope<P> {
  return { v: PROTOCOL_VERSION, id: generateUuidV4(), cmd, p: payload };
}

export function isOk<P>(res: ResponseEnvelope<P>): res is ResponseEnvelopeOk<P> {
  return res.ok === true;
}

/** BLE/LAN requests that have not yet produced a terminal (ok/err) response. */
export interface PendingRequest {
  id: string;
  cmd: CommandName;
  sentAt: number;
  attempt: number;
  resolve: (res: ResponseEnvelope) => void;
  reject: (err: Error) => void;
}

export const REQUEST_TIMEOUT_MS = {
  ble: 5000,
  lan: 3000,
} as const;

export const MAX_RETRIES = 2;
