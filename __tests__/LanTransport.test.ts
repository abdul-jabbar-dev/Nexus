import { hmacSha256Hex, LanTransport } from '../src/connectivity/LanTransport';
import { CommandEnvelope } from '../src/protocol/envelope';

describe('LAN transport signing', () => {
  it('only accepts a health response for the expected firmware device ID', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, deviceId: 'nexus-other' }),
    }) as typeof fetch;

    try {
      const transport = new LanTransport();
      transport.configure({
        baseUrl: 'http://192.168.1.10:80',
        deviceToken: 'device-token',
        signingKey: 'secret-key',
      });
      await expect(transport.verifyReachability(100, 'nexus-expected')).resolves.toBe(false);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('matches the RFC 4231 HMAC-SHA256 test vector', () => {
    expect(
      hmacSha256Hex('key', 'The quick brown fox jumps over the lazy dog'),
    ).toBe('f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8');
  });

  it('sends authenticated JSON with the firmware canonical signing fields', async () => {
    const originalFetch = global.fetch;
    const response = {
      v: 1,
      id: 'command-id',
      ok: true,
      p: {},
    };
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => response,
    });
    global.fetch = fetchMock as typeof fetch;

    try {
      const transport = new LanTransport();
      transport.configure({
        baseUrl: 'http://192.168.1.10:80',
        deviceToken: 'device-token',
        signingKey: 'secret-key',
      });
      const command: CommandEnvelope = {
        v: 1,
        id: 'command-id',
        cmd: 'expression.set',
        p: { expression: 'HAPPY' },
      };
      const before = Date.now();

      await expect(transport.send(command)).resolves.toEqual(response);

      const [url, options] = fetchMock.mock.calls[0] as [
        string,
        RequestInit & { headers: Record<string, string> },
      ];
      const timestamp = Number(options.headers['X-Nexus-Timestamp']);
      const nonce = options.headers['X-Nexus-Nonce'];
      const body = JSON.stringify(command);
      expect(url).toBe('http://192.168.1.10/v1/command');
      expect(options.headers.Authorization).toBe('Bearer device-token');
      expect(timestamp).toBeGreaterThanOrEqual(before);
      expect(nonce).toMatch(/^[0-9a-f]{32}$/);
      expect(options.headers['X-Nexus-Signature']).toBe(
        hmacSha256Hex(
          'secret-key',
          `POST\n/v1/command\n${body}\n${timestamp}\n${nonce}`,
        ),
      );
      expect(options.body).toBe(body);
    } finally {
      global.fetch = originalFetch;
    }
  });
});
