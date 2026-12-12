# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 1.1.x   | Yes       |
| 1.0.x   | Security fixes only |

## Security Guarantees

YTPP - Prism for YouTube is built with strict defense-in-depth practices:

- **Zero unsafe DOM/code sinks**: `src/` contains zero usages of `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `dangerouslySetInnerHTML`, `eval`, `new Function`, or `document.write`. This is enforced in CI on every push and pull request.
- **Strict MV3 Content Security Policy**: `script-src 'self'; object-src 'none';` - 100% self-contained offline UI with zero external scripts, fonts, or CDNs.
- **CSS Injection Protection**: All user-created custom element selectors are validated to block `{`, `}`, `;`, `@import`, `url(`, `expression(`, `javascript:`, and `</style`.
- **Privacy-Preserving SponsorBlock**: Lookups hash the video ID locally using SHA-256 and transmit only the first 4 hex characters (`k-anonymity`). Plaintext video IDs are never sent during segment lookups.
- **Strict MAIN-World Bridge Validation**: Config exchanged between ISOLATED and MAIN worlds is strictly schema-validated; hostile page scripts cannot inject executable code or brick playback (all-3-codec safety guard keeps H.264 unblocked).
- **Zero Telemetry**: Declared via `browser_specific_settings.gecko.data_collection_permissions: { required: ["none"] }`.

## Reporting a Vulnerability

If you discover a security vulnerability, please **do not open a public GitHub issue**. Instead, report it privately via GitHub Security Advisories at:

`https://github.com/mheci/ytpp/security/advisories/new`

Please include:
- A clear description of the issue and affected component
- Steps to reproduce or proof of concept
- Firefox and YTPP version numbers

We aim to acknowledge reports within 48 hours and publish a fix promptly.
