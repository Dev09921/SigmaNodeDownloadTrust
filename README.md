# Sigma Node DownloadTrust

Sigma Node DownloadTrust checks whether a Windows, Android, or macOS installer matches an official release. Give it a public download URL and it returns a JSON report covering the download source, digital signature, publisher identity, and SHA-256 hash.

**File integrity and source authenticity are separate checks.** A mirror may serve a byte-for-byte copy of an official installer without being an authorized distributor. The report shows which claims the evidence supports and which remain unresolved.

## Supported installers

| Platform | Formats | Platform-specific checks |
| --- | --- | --- |
| Windows | EXE, MSI, DLL | Authenticode signatures, signers, version, architecture |
| Android | APK | Signing schemes, certificate fingerprints, package name, version |
| macOS | DMG, PKG, APP bundles in ZIP archives | Signatures, developer identity, available package metadata |

Signature evidence collected on Linux cannot replace native trust checks such as macOS Gatekeeper. DownloadTrust does not scan for malware. A verified installer can still contain harmful software.

## Quick start

These steps assume a fresh checkout on Ubuntu with Node.js 22.18 or later and npm. Local mode listens only on the loopback interface. Payment credentials and OpenRouter access are optional for local verification.

```bash
cd downloadtrust-service
npm ci
# Installing signature and metadata tools requires sudo and network access.
bash scripts/install-tools.sh
cp -n .env.example .env
npm run build
PATH="$PWD/tools:$PATH" npm start
```

In a second terminal, check the server and submit an Android installer:

```bash
curl -sS http://127.0.0.1:8080/healthz
curl -sS http://127.0.0.1:8080/api/verify \
  -H 'Content-Type: application/json' \
  -d '{"downloadUrl":"https://f-droid.org/F-Droid.apk","softwareName":"F-Droid","platform":"android"}'
```

Only `downloadUrl` is required. Use a public HTTP or HTTPS URL. Add `softwareName`, `version`, `architecture`, or `platform` to identify the expected build. Valid platforms are `windows`, `android`, and `macos`.

## Reading the report

Start with `overall`, then inspect `checks` for individual findings. `artifact.sha256` identifies the downloaded file, and `evidence.records` lists the supporting sources.

| `overall` | Meaning |
| --- | --- |
| `verified` | The source, publisher, and file integrity checks passed, with no version, platform, or architecture conflicts. |
| `anomaly` | A check found a conflict, such as a hash mismatch, an invalid signature, or an unexpected version. |
| `inconclusive` | Evidence is incomplete. For example, the publisher may not provide a reference hash for the requested build. |

When enabled, OpenRouter helps locate candidate sources. The engine independently checks official pages, release manifests, or reference downloads before treating a claim as verified.

## Integrations

Both integrations use the same TypeScript verification engine and SQLite evidence cache.

| Integration | Request and delivery | Entry point |
| --- | --- | --- |
| HTTP / A2MCP | `POST /api/verify` returns JSON directly. Deployments can enable x402 payments per request. | [HTTP server](downloadtrust-service/src/server.ts) |
| A2A | The Dev Kit runs a one-time OKX.AI task and delivers a JSON file without calling the paid HTTP endpoint. | [Task handler](downloadtrust-a2a/service/downloadtrust/handler.ts) |

For A2A development, install the backend dependencies first. Then run `npm ci` and `npm run build:core` in `downloadtrust-a2a`. Live tasks also require OnchainOS, the A2A communication component, and the Dev Kit. Set `A2A_AGENT_ID` and `A2A_SERVICE_ID` in `downloadtrust-a2a/.env.binding`. See the [A2A protocol](downloadtrust-a2a/a2a-protocol.json) for input and delivery schemas.

## Testing and configuration

- **Backend:** Run `npm test` in `downloadtrust-service` for offline download, file inspection, and evidence tests.
- **A2A:** After `npm run build:core`, run `npm run check` and `npm test` in `downloadtrust-a2a`. Run `TEST_APK=1 npm test` to download the F-Droid APK and test local delivery and retries.
- **Private configuration:** Use the [environment template](downloadtrust-service/.env.example) to configure your local `.env`. Keep credentials, wallet settings, order databases, logs, and reports out of version control.
