# Security Policy

## Supported Versions

Security updates are applied to the latest release of **W5CDN NTS Traffic Manager** (`w5cdn-nts-traffic`).

| Version | Supported |
| :--- | :---: |
| Latest (`main` / latest GitHub Release) | ✅ |
| Older versions | ❌ |

## Security Architecture

- **Electron Process Hardening**: Runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.
- **Zero Localhost Port Exposure**: Production desktop runtime communicates strictly in-process via Electron IPC.
- **Input & Archive Guards**:
  - `safeChildPath()` prevents path traversal outside designated data directories.
  - `assertSafeXml()` blocks XML `<!DOCTYPE` and `<!ENTITY` (XXE) declarations on QRZ responses.
  - Backup `.zip` archives are validated against Zip-Slip path traversal and uncompressed size limits.
  - Self-updates verify `SHA256SUMS.txt` cryptographic digests before execution.

## Reporting a Vulnerability

Please report security vulnerabilities privately via [GitHub Security Advisories](https://github.com/edenhare/w5cdn-nts-traffic/security/advisories/new) rather than opening a public issue.
