import { createCommand, isOk } from '../src/protocol/envelope';
import {
  getContractBlockers,
  isBleContractVerified,
  isHmacContractVerified,
  isLanContractVerified,
} from '../src/protocol/firmwareContract';
import {
  isValidEventEnvelope,
  isValidResponseEnvelope,
  parseDeviceInfoPayload,
  validateLanBaseUrl,
} from '../src/protocol/validators';
import { REQUEST_TIMEOUT_MS } from '../src/protocol/envelope';

describe('protocol envelope & validators', () => {
  it('creates valid command envelopes and checks response ok', () => {
    const cmd = createCommand('device.info', {});
    expect(cmd.v).toBe(1);
    expect(cmd.cmd).toBe('device.info');
    expect(typeof cmd.id).toBe('string');

    const okRes = { v: 1, id: cmd.id, ok: true, p: { model: 'ESP32-WROOM-DA' } };
    expect(isValidResponseEnvelope(okRes)).toBe(true);
    expect(isOk(okRes)).toBe(true);

    const errRes = { v: 1, id: cmd.id, ok: false, err: { code: 'E_AUTH', msg: 'denied' } };
    expect(isValidResponseEnvelope(errRes)).toBe(true);
    expect(isOk(errRes)).toBe(false);
  });

  it('validates event envelopes and rejects malformed frames', () => {
    expect(isValidEventEnvelope({ v: 1, id: '1', event: 'touch', p: { sensor: 'A' } })).toBe(true);
    expect(isValidEventEnvelope({ v: 1, id: '2', event: 'personality.changed', p: { personalityId: 'CALM' } })).toBe(true);
    expect(isValidEventEnvelope({ v: 1, id: '3', event: 'gesture', p: { gesture: 'tap' } })).toBe(true);
    expect(isValidEventEnvelope({ event: 'touch' })).toBe(false);
    expect(isValidEventEnvelope({ v: 1, id: '4', event: 'unknown.event', p: {} })).toBe(false);
    expect(isValidResponseEnvelope(null)).toBe(false);
  });

  it('validates LAN baseUrl and rejects invalid schemes', () => {
    expect(validateLanBaseUrl('http://192.168.1.42:8080/v1')).toBe('http://192.168.1.42:8080');
    expect(() => validateLanBaseUrl('ftp://192.168.1.42')).toThrow();
    expect(() => validateLanBaseUrl('not-a-url')).toThrow();
  });

  it('parses device.info payload and leaves unreported capabilities null', () => {
    const info = parseDeviceInfoPayload({
      deviceId: 'nexus-01',
      deviceName: 'NEXUS-A1',
      model: 'ESP32-WROOM-DA',
      firmwareVersion: '1.2.0',
      capabilities: { oled: true, audio: false },
      features: ['expressions', 'wifi_setup'],
    });
    expect(info.deviceId).toBe('nexus-01');
    expect(info.capabilities.oled).toBe(true);
    expect(info.capabilities.audio).toBe(false);
    expect(info.capabilities.battery).toBeNull();
    expect(info.features).toEqual(['expressions', 'wifi_setup']);
    expect(info.capabilities.features).toEqual(['expressions', 'wifi_setup']);
  });

  it('reports BLE, LAN, and HMAC contracts verified', () => {
    expect(isBleContractVerified()).toBe(true);
    expect(isLanContractVerified()).toBe(true);
    expect(isHmacContractVerified()).toBe(true);
    expect(getContractBlockers()).toHaveLength(0);
  });

  it('uses a BLE response timeout of at least 4.5 seconds', () => {
    expect(REQUEST_TIMEOUT_MS.ble).toBeGreaterThanOrEqual(4500);
  });

  it('generates valid unique RFC-4122 v4 UUIDs in createCommand even when globalThis.crypto is undefined', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    try {
      const uuidV4Regex =
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
      const c1 = createCommand('expression.set', { expression: 'HAPPY' });
      const c2 = createCommand('expression.set', { expression: 'HAPPY' });

      expect(c1.id).toMatch(uuidV4Regex);
      expect(c2.id).toMatch(uuidV4Regex);
      expect(c1.id).not.toBe(c2.id);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'crypto', originalDescriptor);
      } else {
        delete (globalThis as { crypto?: unknown }).crypto;
      }
    }
  });

  it('falls back when the runtime crypto random-values implementation throws', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', {
      value: {
        getRandomValues: () => {
          throw new Error('getRandomValues is not supported');
        },
      },
      configurable: true,
      writable: true,
    });

    try {
      expect(createCommand('expression.set', { expression: 'HAPPY' }).id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'crypto', originalDescriptor);
      } else {
        delete (globalThis as { crypto?: unknown }).crypto;
      }
    }
  });
});
