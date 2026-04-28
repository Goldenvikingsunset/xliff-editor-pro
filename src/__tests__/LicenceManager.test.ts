/**
 * LicenceManager unit tests.
 * - keytar and https are mocked so tests run offline.
 * - vscode is mocked via moduleNameMapper in jest.config.js.
 */

jest.mock('keytar');
jest.mock('https');

import * as https from 'https';
import { EventEmitter } from 'events';
import { LicenceManager, ActivationResult } from '../LicenceManager';

// ── Helpers ───────────────────────────────────────────────────────

/** Builds a minimal fake ExtensionContext with in-memory globalState. */
function makeContext(): Record<string, unknown> & {
  globalState: { get: jest.Mock; update: jest.Mock; _store: Record<string, unknown> };
} {
  const store: Record<string, unknown> = {};
  return {
    globalState: {
      _store: store,
      get: jest.fn((key: string) => store[key]),
      update: jest.fn((key: string, value: unknown) => {
        store[key] = value;
        return Promise.resolve();
      }),
    },
  };
}

/** Fake LemonSqueezy HTTP response. */
function mockHttpsResponse(statusCode: number, body: object): void {
  const mockedRequest = https.request as jest.Mock;
  mockedRequest.mockImplementation(
    (_options: unknown, callback: (res: EventEmitter & { statusCode: number }) => void) => {
      const res = new EventEmitter() as EventEmitter & { statusCode: number };
      res.statusCode = statusCode;

      const req = {
        on: jest.fn(),
        write: jest.fn(),
        end: jest.fn(),
        setTimeout: jest.fn(),
        destroy: jest.fn(),
      };

      // Defer so the caller can set up listeners first
      setImmediate(() => {
        callback(res);
        res.emit('data', JSON.stringify(body));
        res.emit('end');
      });

      return req;
    }
  );
}

/** Simulate a network error from https.request */
function mockHttpsError(message: string): void {
  const mockedRequest = https.request as jest.Mock;
  mockedRequest.mockImplementation(() => {
    const req = {
      on: jest.fn((event: string, handler: (err: Error) => void) => {
        if (event === 'error') {
          setImmediate(() => handler(new Error(message)));
        }
      }),
      write: jest.fn(),
      end: jest.fn(),
      setTimeout: jest.fn(),
      destroy: jest.fn(),
    };
    return req;
  });
}

// ── Reset singleton between tests ─────────────────────────────────
beforeEach(() => {
  // Access private static via any to reset singleton
  (LicenceManager as unknown as { _instance: undefined })._instance = undefined;
  jest.clearAllMocks();
  // Ensure dev bypass is off during tests
  delete process.env.XLIFF_PRO_DEV;
});

// ── Tests ─────────────────────────────────────────────────────────

describe('LicenceManager.getInstance()', () => {
  it('throws before init', () => {
    expect(() => LicenceManager.getInstance()).toThrow('not initialised');
  });

  it('returns the singleton after init', () => {
    const ctx = makeContext();
    LicenceManager.init(ctx as unknown as import('vscode').ExtensionContext);
    const a = LicenceManager.getInstance();
    const b = LicenceManager.getInstance();
    expect(a).toBe(b);
  });
});

describe('isProActivated()', () => {
  it('returns false when no key stored and no cache', async () => {
    const ctx = makeContext();
    LicenceManager.init(ctx as unknown as import('vscode').ExtensionContext);

    // keytar returns null (no stored key)
    const keytar = require('keytar') as { getPassword: jest.Mock };
    keytar.getPassword.mockResolvedValue(null);

    const result = await LicenceManager.getInstance().isProActivated();
    expect(result).toBe(false);
  });

  it('returns cached isValid=true within grace period without calling LS', async () => {
    const ctx = makeContext();
    // Seed cache — validated 1 hour ago
    const cache = { isValid: true, validatedAt: Date.now() - 3_600_000 };
    ctx.globalState._store['xliffEditorPro.licenceCache'] = cache;
    LicenceManager.init(ctx as unknown as import('vscode').ExtensionContext);

    const result = await LicenceManager.getInstance().isProActivated();
    expect(result).toBe(true);
    // https.request should NOT have been called
    expect(https.request).not.toHaveBeenCalled();
  });

  it('returns cached isValid=false within grace period', async () => {
    const ctx = makeContext();
    const cache = { isValid: false, validatedAt: Date.now() - 1_000 };
    ctx.globalState._store['xliffEditorPro.licenceCache'] = cache;
    LicenceManager.init(ctx as unknown as import('vscode').ExtensionContext);

    const result = await LicenceManager.getInstance().isProActivated();
    expect(result).toBe(false);
  });

  it('re-validates when cache is stale and LS returns valid=true', async () => {
    const ctx = makeContext();
    // Stale cache (8 days ago)
    const cache = { isValid: true, validatedAt: Date.now() - 8 * 24 * 3_600_000 };
    ctx.globalState._store['xliffEditorPro.licenceCache'] = cache;
    LicenceManager.init(ctx as unknown as import('vscode').ExtensionContext);

    const keytar = require('keytar') as { getPassword: jest.Mock };
    keytar.getPassword.mockResolvedValue('VALID-KEY');
    mockHttpsResponse(200, { valid: true });

    const result = await LicenceManager.getInstance().isProActivated();
    expect(result).toBe(true);
    // Cache updated
    const updated = ctx.globalState._store['xliffEditorPro.licenceCache'] as { isValid: boolean };
    expect(updated.isValid).toBe(true);
  });

  it('returns false when stale cache and LS returns valid=false', async () => {
    const ctx = makeContext();
    const staleCache = { isValid: true, validatedAt: Date.now() - 8 * 24 * 3_600_000 };
    ctx.globalState._store['xliffEditorPro.licenceCache'] = staleCache;
    LicenceManager.init(ctx as unknown as import('vscode').ExtensionContext);

    const keytar = require('keytar') as { getPassword: jest.Mock };
    keytar.getPassword.mockResolvedValue('EXPIRED-KEY');
    mockHttpsResponse(200, { valid: false, error: 'Key expired' });

    const result = await LicenceManager.getInstance().isProActivated();
    expect(result).toBe(false);
  });

  it('honours 7-day grace period when API is unreachable (stale valid cache)', async () => {
    const ctx = makeContext();
    // Cache is stale but was valid — 8 days old
    const staleCache = { isValid: true, validatedAt: Date.now() - 8 * 24 * 3_600_000 };
    ctx.globalState._store['xliffEditorPro.licenceCache'] = staleCache;
    LicenceManager.init(ctx as unknown as import('vscode').ExtensionContext);

    const keytar = require('keytar') as { getPassword: jest.Mock };
    keytar.getPassword.mockResolvedValue('SOME-KEY');
    mockHttpsError('ECONNREFUSED');

    const result = await LicenceManager.getInstance().isProActivated();
    // Grace period: was valid, API down → still return true
    expect(result).toBe(true);
  });

  it('returns true when XLIFF_PRO_DEV=true bypasses all checks', async () => {
    process.env.XLIFF_PRO_DEV = 'true';
    const ctx = makeContext();
    LicenceManager.init(ctx as unknown as import('vscode').ExtensionContext);

    const result = await LicenceManager.getInstance().isProActivated();
    expect(result).toBe(true);
    expect(https.request).not.toHaveBeenCalled();
  });
});

describe('activateKey()', () => {
  it('stores key in keytar and updates cache on success', async () => {
    const ctx = makeContext();
    LicenceManager.init(ctx as unknown as import('vscode').ExtensionContext);
    mockHttpsResponse(200, { valid: true });

    const keytar = require('keytar') as { setPassword: jest.Mock; getPassword: jest.Mock };
    keytar.setPassword.mockResolvedValue(undefined);

    const result: ActivationResult = await LicenceManager.getInstance().activateKey('GOOD-KEY');
    expect(result.success).toBe(true);
    expect(keytar.setPassword).toHaveBeenCalledWith('xliff-editor-pro', 'licence-key', 'GOOD-KEY');
    const cache = ctx.globalState._store['xliffEditorPro.licenceCache'] as { isValid: boolean };
    expect(cache.isValid).toBe(true);
  });

  it('returns error and does not store key when LS returns invalid', async () => {
    const ctx = makeContext();
    LicenceManager.init(ctx as unknown as import('vscode').ExtensionContext);
    mockHttpsResponse(200, { valid: false, error: 'Key not found' });

    const keytar = require('keytar') as { setPassword: jest.Mock };
    const result: ActivationResult = await LicenceManager.getInstance().activateKey('BAD-KEY');
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Key not found|Invalid/);
    expect(keytar.setPassword).not.toHaveBeenCalled();
  });

  it('returns network error message when API unreachable', async () => {
    const ctx = makeContext();
    LicenceManager.init(ctx as unknown as import('vscode').ExtensionContext);
    mockHttpsError('ECONNREFUSED');

    const result: ActivationResult = await LicenceManager.getInstance().activateKey('ANY-KEY');
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Could not reach licence server/);
  });
});

describe('clearLicence()', () => {
  it('clears cache and deletes keytar entry', async () => {
    const ctx = makeContext();
    ctx.globalState._store['xliffEditorPro.licenceCache'] = { isValid: true, validatedAt: Date.now() };
    LicenceManager.init(ctx as unknown as import('vscode').ExtensionContext);

    const keytar = require('keytar') as { deletePassword: jest.Mock };
    keytar.deletePassword.mockResolvedValue(true);

    await LicenceManager.getInstance().clearLicence();
    expect(ctx.globalState._store['xliffEditorPro.licenceCache']).toBeUndefined();
    expect(keytar.deletePassword).toHaveBeenCalledWith('xliff-editor-pro', 'licence-key');
  });
});
