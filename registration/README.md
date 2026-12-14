# GST Registration

A standalone product. `index.html`, `app.js` and `inbox.js` own navigation, PIN, settings and document imports. The scanner, workbench, portal helpers, basket and encrypted Drive protocol are maintained in `web/js/reg-*.js`. CloudGST does not ship those modules. Only the native host code, share queue, general styles and offline vendor libraries are reused.

1. `npm ci --ignore-scripts && npm run build:web && npm test` at the repository root.
2. `node scripts/stage-registration.js android` (or `ios`, `desktop`) creates a disposable project in `build/registration-<platform>`. Do not edit staged copies. Use `.github/workflows/registration.yml` for platform build commands. Update `registration/product.json` before publishing a new standalone version.
3. Run `node scripts/check-registration-basket.js`, `node scripts/check-registration-cloud.js` and `node scripts/check-registration-documents.js` with Playwright Chromium installed. These use synthetic data and mock native APIs. Device QA should cover simultaneous installations, PIN relock, share targets, scanner OCR, portal autofill, restarting with pending drafts and offline use.

Android uses a separate application ID and FileProvider. Apple builds have a separate bundle, keychain service, Share extension and App Group; iOS and Windows use port 18473, separate from CloudGST. Windows uses its own Electron userData profile. The local PIN is a UI lock; protect the device. Cloud access is opt-in and compatible with the existing [encrypted baskets](../docs/REGISTRATION_BASKETS.md).
