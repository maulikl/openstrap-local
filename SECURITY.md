# Security Policy

OpenStrap Local is a local-first, self-hosted analytics workbench for personal biometric exports. It is designed to run on hardware you control, with no cloud dependency, no telemetry, and no bundled external assets. This document describes the security model, deployment guidance, and how to report vulnerabilities.

## Supported Versions

Security fixes are provided for the latest `0.2.x` release line on a best-effort basis.

## Local-First Security Model

- **Your data stays local.** Uploaded exports, derived daily metrics, Parquet telemetry, SQLite metadata, saved AI reports, and AI configuration live under `DATA_DIR` (default `/data`, bind-mounted to `./data` by Docker Compose).
- **No phone-home behavior.** The server does not send analytics, usage telemetry, crash reports, or health data to the OpenStrap project.
- **Offline UI assets.** The production SPA is built into the image and served by the Go server; it does not load third-party CDNs, fonts, or scripts at runtime.
- **Container hardening.** The runtime image runs as a non-root user (`openstrap`, UID/GID `10001`), drops privilege escalation via `no-new-privileges:true` in Compose, and healthchecks derive the port from `ADDR`.
- **Default local convenience is not authentication.** `AUTH_TOKEN` is blank by default so localhost development is frictionless. Anyone who can reach the port can read and modify your local instance unless you configure a token or restrict network access.
- **Personal data sensitivity.** Treat `./data` as sensitive health information. Backups, snapshots, exports, and `.env` files may contain personal measurements and API keys.

## Enable Authentication (`AUTH_TOKEN`)

Set a long, random token in `.env`:

```bash
printf 'AUTH_TOKEN=%s\n' "$(openssl rand -hex 32)" >> .env
docker compose up -d
```

When `AUTH_TOKEN` is set:

- All `/api/v1/*` endpoints require either `Authorization: Bearer <token>` or `X-API-Key: <token>`.
- `GET /api/v1/health` remains unauthenticated so container healthchecks work, and reports `"authRequired": true`.
- Missing or invalid credentials return `401` with `{ "error": "..." }`.
- The token is read from the environment; it is never stored in `meta.sqlite`.

Do not commit `.env` to version control. Rotate the token by updating `.env` and restarting the container. If the instance may have been reachable by an untrusted party while `AUTH_TOKEN` was blank, rotate the token and review `./data` and AI report history.

### CORS (`CORS_ORIGINS`)

`CORS_ORIGINS` is an optional comma-separated allowlist of browser origins permitted to call the API:

```bash
CORS_ORIGINS=https://openstrap.tailnet.ts.net,http://localhost:5173
```

Leave it blank for local same-origin use. Do not use a wildcard or reflect arbitrary origins on a network-exposed instance. Only list origins you control.

## Network Exposure and Tailscale Serve

Docker Compose publishes the service port on the host. On a machine with a public or untrusted LAN interface, that port may be reachable from other hosts unless you firewall it or bind it to loopback (for example, change the port mapping to `127.0.0.1:${PORT:-8080}:8080`).

The recommended way to reach OpenStrap Local from your own laptop, tablet, or phone is [Tailscale Serve](https://tailscale.com/kb/1312/serve):

```bash
tailscale serve --bg 8080
tailscale serve status
```

Tailscale Serve terminates HTTPS on your tailnet and proxies to the local service without opening router ports.

**Guidance and warnings:**

- **Always set `AUTH_TOKEN` before enabling Tailscale Serve or any non-loopback exposure.** Tailscale identity authenticates devices, not individual applications; a shared tailnet member or a misconfigured ACL could otherwise open your health dashboard and upload/SQL/AI controls.
- **Never expose OpenStrap Local to the public internet.** Do not use Tailscale Funnel or a public reverse proxy without an authentication layer in front. This project does not claim to be an internet-facing hardened multi-tenant service.
- **Use tailnet ACLs to limit reachability.** If your tailnet includes shared users, contractors, family devices, or tagged servers that should not access the service, restrict access to your own user and specific devices/tags. For example, block the server port for broad groups and allow only the intended source:
  ```jsonc
  {
    "acls": [
      // ...existing rules...
      { "action": "accept", "src": ["autogroup:member"], "dst": ["tag:openstrap:443"] }
    ],
    "tagOwners": {
      "tag:openstrap": ["autogroup:admin"]
    }
  }
  ```
  Narrow `src` to specific user emails or device tags rather than a shared group. Remember that any device allowed to reach port 443 on the tagged node can use Serve.
- **Do not rely on a shared tailnet as your only access control.** If you do not administer every member/device in the tailnet, add `AUTH_TOKEN`, restrict ACLs, or move the server to a private tailnet you control.
- **Stop sharing when finished:** `tailscale serve reset` removes the Serve configuration.
- If you only need local access on the host, disabling the Compose port publication and using `docker compose exec` is not supported for the web UI; at minimum bind the published port to `127.0.0.1`.

## SQL Workbench Sandboxing Guarantees

The SQL Workbench is intentionally read-only and restricted:

- Queries run against an in-memory DuckDB instance containing only views/tables materialized from local metadata and Parquet files. User SQL cannot open arbitrary files, attach databases, install/load extensions, or call external programs.
- Input is tokenised and comments are stripped before validation. Only a single statement led by `SELECT`, `WITH`, `EXPLAIN`, `DESCRIBE`, or `SHOW` is accepted. Exports accept only `SELECT` or `WITH`.
- Statement-changing and side-effecting keywords are rejected even when nested, including `INSERT`, `UPDATE`, `DELETE`, `CREATE`, `DROP`, `ALTER`, `TRUNCATE`, `REPLACE`, `MERGE`, `ATTACH`, `DETACH`, `COPY`, `INSTALL`, `LOAD`, `PRAGMA`, `SET`, `EXPORT`, `IMPORT`, `VACUUM`, `CHECKPOINT`, `CALL`, `GRANT`, `REVOKE`, transaction keywords, and more. Dollar quoting and multiple statements are rejected.
- Interactive query results are capped at 5,000 rows (`truncated: true` when more rows are available). CSV/Parquet exports are generated server-side and streamed back.
- DuckDB is configured with a 1.5 GB memory limit and 4 threads, but a complex query can still consume CPU/memory or run for a long time; restrict who can reach the API on shared systems.
- This is defense-in-depth for local analytics, not a multi-tenant security boundary against hostile authenticated users. If you need untrusted-user isolation, run OpenStrap Local in a dedicated VM/container with resource limits.

## AI API Keys, Storage, and Privacy

- **AI is off by default.** Deterministic insights run entirely locally and make zero outbound AI calls.
- **BYOK configuration storage.** If you configure AI through the UI, provider, base URL, model, and API key are stored in `./data/meta.sqlite` (table `ai_config`) — **the API key is stored in plaintext in that SQLite file**. Environment variables in `.env` are another plaintext location. Protect `./data` and `.env` with OS permissions, full-disk encryption, and careful backup handling. The API never returns the saved key; `GET /api/v1/ai/config` only reports `hasApiKey`.
- **Clearing keys.** Use `PUT /api/v1/ai/config` with `clearApiKey: true`, `DELETE /api/v1/ai/config`, or remove `AI_API_KEY` from `.env` / the UI config. If a key may have leaked, revoke it with your AI provider.
- **What is sent.** When you explicitly run an AI test or analysis, the server makes an HTTPS request (or local request for Ollama) to your configured provider. Analysis sends a system prompt, the selected preset instructions (and your custom question, if any), and a compact **deterministic dossier** containing only aggregated/statistical summaries: `generatedAt`, `windowDays`, `dataQuality`, ACWR, anomalies, lagged correlations, workout impacts, sleep architecture, raw telemetry summary statistics, provenance seams, and up to 30 recent compact daily rows (`date`, `source`, `imported`, `readiness`, `rmssd`, `rhr`, `strain`, `tstMin`, `efficiency`, `respRate`). Missing fields are `null`.
- **What is not sent.** Raw 1 Hz/RR samples, SQL query results, raw database files, device identifiers, uploaded filenames, and session-level history are not included in the dossier. Your custom question is sent verbatim, so do not include identifying details in it.
- **Provider terms apply.** Your AI provider receives the dossier and request metadata (such as IP address and API key) under its own privacy and retention policies. For a fully local setup, point `AI_PROVIDER=ollama` (or `openai_compat`) at a model you host.

## Reporting a Vulnerability

Please report security issues privately rather than opening a public GitHub issue.

1. Use GitHub's **Security → Report a vulnerability** (private security advisory) for this repository. If advisories are unavailable, contact the repository maintainers privately through their listed GitHub profile.
2. Include: affected version/commit, a clear description of the issue and impact, reproduction steps or a minimal proof of concept, and any suggested remediation.
3. **Do not include real personal health exports, API keys, `AUTH_TOKEN` values, or other sensitive data** in the report. Use synthetic test data and redact logs.
4. Allow time for triage and a coordinated fix before public disclosure. We aim to acknowledge reports within a few business days and will credit reporters who wish to be named.

Out of scope: issues that require an already-compromised host, physical access, or knowingly exposing an unauthenticated instance to the public internet; vulnerabilities solely in third-party dependencies that are already publicly disclosed without a project-specific impact.
