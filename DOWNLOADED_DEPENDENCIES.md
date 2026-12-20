# Downloaded Dependencies & Disk Size Log

Generated after running `npm install` in `c:\Users\veerv\OneDrive\Desktop\gemi_swiggy`.

## Summary
- **Install Command:** `npm install` (npm workspaces: root, `packages/shared`, `apps/mcp-server`, `apps/api`, `apps/web`)
- **Total Packages Installed:** 383 packages + workspace links (389 audited)
- **Total `node_modules/` Disk Usage:** **150.93 MB** (`158,259,945` bytes across all direct and transitive dependencies; `apps/mcp-server` reuses already-installed `@modelcontextprotocol/sdk`, `express`, `cors`, `dotenv`, `zod`, `tsx`)

---

## Direct Dependencies (with Exact Installed Versions & Package Directory Sizes)

| Workspace | Package | Version | Unpacked Size (Bytes) | Human Size |
| :--- | :--- | :---: | :---: | :---: |
| root (dev) | `concurrently` | `9.2.5` | 421,536 B | 411.7 KB (0.40 MB) |
| root (dev) | `typescript` | `5.9.3` | 23,625,066 B | 23,071.4 KB (22.53 MB) |
| root (dev) | `vitest` | `3.2.7` | 1,381,329 B | 1,349.0 KB (1.32 MB) |
| `packages/shared` | `zod` | `3.25.76` | 3,594,196 B | 3,510.0 KB (3.43 MB) |
| `apps/api` | `@google/genai` | `0.10.0` | 5,432,078 B | 5,304.8 KB (5.18 MB) |
| `apps/api` | `@modelcontextprotocol/sdk` | `1.32.2` | 5,501,698 B | 5,372.8 KB (5.25 MB) |
| `apps/api` | `cors` | `2.8.6` | 19,956 B | 19.5 KB (0.02 MB) |
| `apps/api` | `dotenv` | `16.6.1` | 76,591 B | 74.8 KB (0.07 MB) |
| `apps/api` | `express` | `4.22.3` | 273,062 B | 266.7 KB (0.26 MB) |
| `apps/api` (dev) | `tsx` | `4.23.16` | 405,249 B | 395.8 KB (0.39 MB) |
| `apps/api` (dev) | `supertest` | `7.3.2` | 57,928 B | 56.6 KB (0.06 MB) |
| `apps/api` (dev) | `@types/cors` | `2.8.19` | 6,148 B | 6.0 KB (0.01 MB) |
| `apps/api` (dev) | `@types/express` | `5.0.6` | 7,576 B | 7.4 KB (0.01 MB) |
| `apps/api` (dev) | `@types/node` | `22.20.8` | 2,439,836 B | 2,382.7 KB (2.33 MB) |
| `apps/api` (dev) | `@types/supertest` | `6.0.3` | 8,082 B | 7.9 KB (0.01 MB) |
| `apps/web` | `framer-motion` | `12.43.0` | 4,792,116 B | 4,679.8 KB (4.57 MB) |
| `apps/web` | `lucide-react` | `0.475.0` | 34,823,720 B | 34,007.5 KB (33.21 MB) |
| `apps/web` | `react` | `18.3.1` | 318,101 B | 310.6 KB (0.30 MB) |
| `apps/web` | `react-dom` | `18.3.1` | 4,513,549 B | 4,407.8 KB (4.30 MB) |
| `apps/web` (dev) | `@vitejs/plugin-react` | `4.7.0` | 60,271 B | 58.9 KB (0.06 MB) |
| `apps/web` (dev) | `autoprefixer` | `10.7.1` | 210,569 B | 205.6 KB (0.20 MB) |
| `apps/web` (dev) | `postcss` | `8.5.35` | 221,732 B | 216.5 KB (0.21 MB) |
| `apps/web` (dev) | `tailwindcss` | `3.4.19` | 5,590,081 B | 5,459.1 KB (5.33 MB) |
| `apps/web` (dev) | `vite` | `7.3.8` | 2,244,502 B | 2,191.9 KB (2.14 MB) |
| `apps/web` (dev) | `@types/react` | `18.3.33` | 439,057 B | 428.8 KB (0.42 MB) |
| `apps/web` (dev) | `@types/react-dom` | `18.3.7` | 38,213 B | 37.3 KB (0.04 MB) |

---

## Largest Transitive / Shared Packages in `node_modules/`

| Package / Scope | Unpacked Size (Bytes) | Human Size |
| :--- | :---: | :---: |
| `@esbuild` | 11,695,109 B | 11.15 MB |
| `@babel` | 8,466,338 B | 8.07 MB |
| `@rollup` | 5,158,125 B | 4.92 MB |
| `rxjs` | 4,497,673 B | 4.29 MB |
| `motion-dom` | 3,459,174 B | 3.30 MB |
| `@types` (all scoped types) | 3,337,420 B | 3.18 MB |
| `rollup` | 3,123,103 B | 2.98 MB |
| `jiti` | 2,003,102 B | 1.91 MB |
| `csstype` | 1,346,277 B | 1.28 MB |
| `hono` | 1,322,550 B | 1.26 MB |
| `superagent` | 1,270,637 B | 1.21 MB |
| `@noble` | 1,146,340 B | 1.09 MB |
| `sucrase` | 1,137,073 B | 1.08 MB |
| `ajv` | 1,033,496 B | 0.99 MB |
| `google-auth-library` | 611,526 B | 0.58 MB |

---

## Notes
- No external binary installers, Docker images, or Python environments were downloaded.
- All Google Fonts (`Plus Jakarta Sans`, `Inter`, `JetBrains Mono`) will be loaded at runtime from `fonts.googleapis.com` in `apps/web/index.html` (no local font files downloaded).
- **Security Audit (`npm audit fix`, no `--force`, 2026-12-19):** 0 packages changed (`up to date, audited 389 packages`). Remaining advisories all require breaking major upgrades or upstream parent bumps:
  - `zod <4.6.6` (high, via `@google/genai 0.10.0`) — fix requires breaking `zod@4.6.7`.
  - `uuid <11.1.1` (moderate, via `gaxios 6.4.0–6.7.1` under `@google/genai`) — pinned by parent version range.
  - `@vitest/mocker` (moderate) & `tinypool` (critical, dev-only under `vitest@3.2.7`) — fix requires breaking `vitest@5.1.2`.
  - No `--force` was run to avoid breaking workspaces/SDK compatibility.
