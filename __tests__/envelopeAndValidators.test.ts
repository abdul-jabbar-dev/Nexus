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
    expect(isValidEventEnvelope({ event: 'touch' })).toBe(false);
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
    });
    expect(info.deviceId).toBe('nexus-01');
    expect(info.capabilities.oled).toBe(true);
    expect(info.capabilities.audio).toBe(false);
    expect(info.capabilities.battery).toBeNull();
  });

  it('reports BLE contract verified while LAN and HMAC remain blocked', () => {
    expect(isBleContractVerified()).toBe(true);
    expect(isLanContractVerified()).toBe(false);
    expect(isHmacContractVerified()).toBe(false);
    expect(getContractBlockers().length).toBe(2);
  });
});
