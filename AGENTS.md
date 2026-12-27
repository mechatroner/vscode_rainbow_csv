# Repository Instructions for Agents

## Running Tests

- **Unit tests (fast, no VS Code):**
  ```bash
  node ./test/suite/run_unit_tests.js
  ```
- **Integration tests (runs unit tests first, then launches local VS Code in an isolated profile):**
  Use `--delay-ms=100` so visual pauses between test steps are capped at 0.1s instead of the default multi-second delays meant for human observation:
  ```bash
  node ./test/runTest.js --delay-ms=100
  ```
  (Equivalent environment variable: `RAINBOW_CSV_TEST_DELAY_MS=100`. RBQL and dialect webview waits poll for completion and also cap their simulated user delay; `test_huge_file` latency-adjusted sleeps are kept intact.)
- **Custom VS Code binary:** Set `VSCODE_BIN=/path/to/code`.

## Post-Publish Verification

To run the full unit and integration test suite against the exact packaged `.vsix` instead of the local checkout:

- **Latest version matching `package.json` from the VS Code Marketplace:**
  ```bash
  node ./test/runTest.js --marketplace --delay-ms=100
  ```
- **Specific Marketplace version (e.g., `3.24.2`):**
  ```bash
  node ./test/runTest.js --marketplace=3.24.2 --delay-ms=100
  ```
- **Local `.vsix` file (e.g., pre-publish `vsce package` output):**
  ```bash
  node ./test/runTest.js --vsix path/to/rainbow-csv-X.Y.Z.vsix --delay-ms=100
  ```

Both modes extract the VSIX into a temporary directory under `/tmp` (or `os.tmpdir()` on Windows), copy this repo's `test/` directory into the extracted `extension/` folder so in-process `require('../../...')` calls execute the packaged code, run unit + VS Code integration tests in an isolated profile, and delete all temporary files afterward. (Note: `CopyBack` mutates `countries.csv` only inside the temporary copy.)

## Project Conventions

- Keep the extension and test suite dependency-free at runtime (do not add `@vscode/test-electron` or runtime dependencies).
- JavaScript targets `ecmaVersion: 8` (see `eslint.config.mjs`): avoid optional chaining (`?.`), nullish coalescing (`??`), and optional `catch` bindings; always terminate statements with semicolons; no trailing spaces.
- See `DEV_README.md` for linting, web-extension tests, packaging, and publishing commands.
