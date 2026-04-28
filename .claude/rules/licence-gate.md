# Rule: Pro Feature Gating (LemonSqueezy)

## Gate Pattern
Pro-gated features MUST use this pattern — never throw, never crash.

```typescript
// In any Pro feature handler:
async function translateMissing() {
  if (!await LicenceManager.getInstance().isProActivated()) {
    LicenceManager.getInstance().showUpgradePrompt('DeepL Translation');
    return; // ← early return, no error
  }
  // ... Pro logic
}
```

## UI Gate Pattern (Webview)
In the grid, Pro features show a lock icon:
```typescript
// Webview message to render a gated button:
{ type: 'renderProFeature', feature: 'translate', locked: true }
// Grid renders: 🔒 Translate Missing (Upgrade to Pro)
// Click → posts { type: 'requestUpgrade', feature: 'translate' } back to extension
```

## LicenceManager Contract
- `isProActivated(): Promise<boolean>` — checks cache first, validates with LS if stale
- `activateKey(key: string): Promise<ActivationResult>` — calls LemonSqueezy API
- `showUpgradePrompt(featureName: string): void` — VS Code info message with Buy button
- `clearLicence(): Promise<void>` — for deactivation/transfer

## Storage
- Licence key stored via `keytar` (system credential store — never in settings.json)
- Validation cache: `ExtensionContext.globalState` with TTL of 7 days
- Grace period: if API unreachable, cached `isValid=true` lasts 7 days before expiry prompt

## Dev Bypass
```bash
# In .env.local (gitignored) — set before F5 debugging:
XLIFF_PRO_DEV=true
```
In `LicenceManager.ts`:
```typescript
if (process.env.XLIFF_PRO_DEV === 'true') { return true; }
```
**Remove from production build** — esbuild `define` replaces it:
```js
// esbuild.config.js
define: { 'process.env.XLIFF_PRO_DEV': '"false"' } // ← hardcoded in prod
```

## LemonSqueezy Endpoint
```
POST https://api.lemonsqueezy.com/v1/licenses/validate
Body: { license_key: string, instance_name: 'xliff-editor-pro' }
```
Store the `store_id` and `product_id` in CLAUDE.md once the LS product is created.
