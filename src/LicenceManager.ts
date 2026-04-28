import * as vscode from 'vscode';
import * as https from 'https';

// keytar loaded via require so it can be mocked in tests and is correctly
// handled as a native external by esbuild.
function requireKeytar(): typeof import('keytar') | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('keytar') as typeof import('keytar');
  } catch {
    return null;
  }
}

const KEYTAR_SERVICE = 'xliff-editor-pro';
const KEYTAR_ACCOUNT = 'licence-key';
const LS_VALIDATE_URL = 'https://api.lemonsqueezy.com/v1/licenses/validate';
const INSTANCE_NAME = 'xliff-editor-pro';

// LemonSqueezy store IDs — do not change without updating CLAUDE.md
export const LS_PRODUCT_ID = 1007892;
export const LS_VARIANT_ANNUAL = 1581419;   // £29.99/year
export const LS_VARIANT_LIFETIME = 1581427; // £79.99 one-time
const LS_CHECKOUT_URL = 'https://app.lemonsqueezy.com/share/1007892';

interface CachedValidation {
  isValid: boolean;
  validatedAt: number; // epoch ms
}

interface LsValidateResponse {
  valid?: boolean;
  error?: string;
}

const GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const CACHE_KEY = 'xliffEditorPro.licenceCache';

export interface ActivationResult {
  success: boolean;
  error?: string;
}

export class LicenceManager {
  private static _instance: LicenceManager | undefined;
  private _context: vscode.ExtensionContext | undefined;

  private constructor() {}

  static init(context: vscode.ExtensionContext): void {
    LicenceManager._instance = new LicenceManager();
    LicenceManager._instance._context = context;
  }

  static getInstance(): LicenceManager {
    if (!LicenceManager._instance) {
      throw new Error('LicenceManager not initialised — call LicenceManager.init() first');
    }
    return LicenceManager._instance;
  }

  /**
   * Check if Pro is activated. Returns cached result within grace period.
   * Re-validates against LemonSqueezy when the cache is stale.
   * Never throws — returns false on any error.
   */
  async isProActivated(): Promise<boolean> {
    // Dev bypass — replaced with '"false"' by esbuild in production
    if (process.env.XLIFF_PRO_DEV === 'true') {
      return true;
    }

    const cached = this._context?.globalState.get<CachedValidation>(CACHE_KEY);
    if (cached) {
      const age = Date.now() - cached.validatedAt;
      if (age < GRACE_PERIOD_MS) {
        return cached.isValid;
      }
    }

    // Cache stale or absent — re-validate with stored key
    const key = await this._getStoredKey();
    if (!key) { return false; }

    try {
      const result = await this._validateWithLS(key);
      await this._updateCache(result.valid);
      return result.valid;
    } catch {
      // API unreachable — honour grace period if previously validated
      if (cached?.isValid) { return true; }
      return false;
    }
  }

  /**
   * Validate and activate a licence key.
   * Stores the key in the system credential store on success.
   */
  async activateKey(key: string): Promise<ActivationResult> {
    try {
      const result = await this._validateWithLS(key);
      if (!result.valid) {
        return { success: false, error: result.error ?? 'Invalid licence key' };
      }
      const kt = requireKeytar();
      if (kt) {
        await kt.setPassword(KEYTAR_SERVICE, KEYTAR_ACCOUNT, key);
      }
      await this._updateCache(true);
      return { success: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      return { success: false, error: `Could not reach licence server: ${msg}` };
    }
  }

  async promptEnterKey(): Promise<void> {
    const key = await vscode.window.showInputBox({
      prompt: 'Enter your XLIFF Editor Pro licence key',
      placeHolder: 'XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX',
      ignoreFocusOut: true,
    });
    if (!key) { return; }

    const result = await this.activateKey(key.trim());
    if (result.success) {
      vscode.window.showInformationMessage('XLIFF Editor Pro activated! Thank you for your support.');
    } else {
      vscode.window.showErrorMessage(`Activation failed: ${result.error}`);
    }
  }

  showUpgradePrompt(featureName: string): void {
    void vscode.window.showInformationMessage(
      `${featureName} is a Pro feature. Upgrade to unlock it.`,
      'Get Pro',
      'Enter Licence Key'
    ).then(selection => {
      if (selection === 'Get Pro') {
        void vscode.env.openExternal(vscode.Uri.parse(LS_CHECKOUT_URL));
      } else if (selection === 'Enter Licence Key') {
        void vscode.commands.executeCommand('xliffEditorPro.enterLicenceKey');
      }
    });
  }

  /** Remove stored licence key and clear the validation cache. */
  async clearLicence(): Promise<void> {
    await this._context?.globalState.update(CACHE_KEY, undefined);
    const kt = requireKeytar();
    if (kt) {
      await kt.deletePassword(KEYTAR_SERVICE, KEYTAR_ACCOUNT);
    }
  }

  private async _getStoredKey(): Promise<string | null> {
    const kt = requireKeytar();
    if (!kt) { return null; }
    return kt.getPassword(KEYTAR_SERVICE, KEYTAR_ACCOUNT);
  }

  private async _updateCache(isValid: boolean): Promise<void> {
    const cache: CachedValidation = { isValid, validatedAt: Date.now() };
    await this._context?.globalState.update(CACHE_KEY, cache);
  }

  /** POST to LemonSqueezy /v1/licenses/validate. Rejects on network error. */
  private _validateWithLS(key: string): Promise<{ valid: boolean; error?: string }> {
    return new Promise((resolve, reject) => {
      const body = JSON.stringify({ license_key: key, instance_name: INSTANCE_NAME });
      const url = new URL(LS_VALIDATE_URL);

      const options: https.RequestOptions = {
        hostname: url.hostname,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      };

      const req = https.request(options, res => {
        let data = '';
        res.on('data', (chunk: string) => { data += chunk; });
        res.on('end', () => {
          try {
            const json = JSON.parse(data) as LsValidateResponse;
            resolve({ valid: json.valid === true, error: json.error });
          } catch {
            reject(new Error('Invalid response from licence server'));
          }
        });
      });

      req.on('error', reject);
      req.setTimeout(10_000, () => {
        req.destroy();
        reject(new Error('Licence server timeout'));
      });
      req.write(body);
      req.end();
    });
  }
}
