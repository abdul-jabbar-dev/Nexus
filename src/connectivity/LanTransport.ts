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

  async verifyReachability(timeoutMs = REQUEST_TIMEOUT_MS.lan): Promise<boolean> {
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
      return res.ok;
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
    if (!this.creds || this.ws || !isLanContractVerified()) return;
    const wsUrl = this.creds.baseUrl.replace(/^http/, 'ws') + FIRMWARE_CONTRACT.lan.wsPath;
    this.ws = new WebSocket(wsUrl);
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
  _method: string,
  _path: string,
  _body: string,
  _signingKey: string,
): Promise<{ signature: string; timestamp: number; nonce: string }> {
  if (!isHmacContractVerified()) {
    throw new LanTransportError(
      'CONTRACT_BLOCKED',
      'HMAC signing blocked until firmware canonicalization, algorithm, and encoding are verified.',
    );
  }
  throw new LanTransportError('CONTRACT_BLOCKED', 'HMAC signing not yet implemented.');
}
