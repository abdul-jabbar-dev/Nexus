/**
 * NEXUS device protocol v1 — transport-agnostic message envelope.
 * Same shape travels over BLE and the local HTTP/WebSocket API.
 * This is a PROPOSED contract: the firmware must implement a matching
 * dispatcher before any of this does anything on a real device.
 */
import { v4 as uuidv4 } from 'uuid';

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
  | 'expression.set'
  | 'personality.set'
  | 'gesture.set'
  | 'music.control'
  | 'battery.get'
  | 'wifi.set'
  | 'ota.status';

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
  event: 'expression.changed' | 'touch' | 'battery.changed' | 'wifi.changed';
  p: P;
}

export function createCommand<P>(cmd: CommandName, payload: P): CommandEnvelope<P> {
  return { v: PROTOCOL_VERSION, id: uuidv4(), cmd, p: payload };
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
  ble: 1500,
  lan: 3000,
} as const;

export const MAX_RETRIES = 2;
