# Contributing

## Set up

Requirements: `make`, Node.js 22, and Go as in [go.mod](go.mod) (`GOTOOLCHAIN=auto` fetches it).

```bash
make web/node_modules   # frontend dependencies
make hooks              # pre-commit checks, once per clone
WGDASH_DRY_RUN=1 WGDASH_STATE=./dev-state.json go run ./cmd/wgdash set-password
make dev                # API in dry-run mode on :8080, Vite on http://localhost:5173
```

Dry-run mode never runs `ip`, `wg` or `nft`. **Routing → Applied plan** shows what would run. `dev-state.json` contains private keys; it is git-ignored.

## Layout

| Path | Content |
|---|---|
| `cmd/wgdash/` | CLI, listeners, certificates |
| `internal/store/` | State model, validation, persistence, keys, backups |
| `internal/render/` | State → WireGuard configs, nftables, routes, Linux and MikroTik scripts |
| `internal/system/` | Applies the plan, reads `wg show`, audits the host |
| `internal/api/` | HTTP API, sessions, access control, serves the frontend |
| `internal/auth/` | TOTP, recovery codes, WebAuthn |
| `internal/connlog/` | Connection log |
| `internal/update/` | Release check, self-update |
| `web/` | Dashboard: React 19, TypeScript, Vite, Tailwind CSS 4, shadcn/ui, TanStack Query |
| `deploy/` | Installer, systemd unit |

The backend uses the standard library, `golang.org/x/crypto` and `golang.org/x/term`. `web/dist` is embedded with `go:embed`.

## Checks

| Command | Runs |
|---|---|
| `make lint` | gofmt, `go vet`, Prettier, `tsc`, `sh -n` |
| `make test` | `go vet`, `go test`, `tsc`, Vitest |
| `make check` | `make lint`, `go test`, Vitest |
| `make format` | Rewrites Go and frontend sources |
| `make build` | `bin/wgdash` for Linux, with the dashboard embedded |
| `make dist` | Release tarballs, `SHA256SUMS`, `install.sh` |

CI runs lint and tests on pull requests, on `main` and on version tags. It also runs the `internal/render` tests as root, where `nft -c` checks the generated rules. Without root, or without `nft`, that check is skipped.

The [pre-commit hook](.githooks/pre-commit) runs only what the staged files need:

| Staged | Checks |
|---|---|
| Anything | No state files, `.env` files, keys or build output |
| Go | gofmt, `go vet`, `go test` |
| `web/` | Prettier, `tsc` |
| Shell scripts | `sh -n`, and `shellcheck` if installed |
| `CHANGELOG.md` | Every `## ` heading is a version |

gofmt, Prettier and the changelog check read the staged content. The others read the working copy.

## Conventions

### Go

- Prefer the standard library. Justify a new dependency.
- `internal/render` is pure: no host access, testable without root. Commands run only in `internal/system`.
- Validate in `internal/store`. The dashboard shows its errors as they are, so write them for its users.
- Test new behaviour in the same package.

### Frontend

- `src/components/ui` holds the [shadcn/ui](https://ui.shadcn.com) primitives. Change them there if the change applies everywhere. Add one with `cd web && npx shadcn@latest add <component>`.
- Use the colour tokens from [web/src/index.css](web/src/index.css); no hard-coded colours. Each has one meaning:

  | Token | Meaning |
  |---|---|
  | `success`, `warning`, `destructive` | Status |
  | `public` (blue) | Reachable from the internet |
  | `nav` (violet) | Current page and focus in the top navigation |
  | `tint-*` | Separates surfaces |

- Separate surfaces by fill, not by borders. Neighbouring `Card`s get different tones (`TONE_CYCLE`). Nested content uses `bg-raised`, `bg-sunk` or `bg-chip`. Form controls keep their outline.
- Wrap form controls in `Field`, which connects labels and hints. Put rarely used settings behind `MoreToggle`. Ask before a form discards input.
- Confirm a change where it happened (`CopyButton`, undo). Use `typeToConfirm` only for deletions that take public addresses or LANs with them.
- Respect `prefers-reduced-motion`: `index.css` covers CSS animations; use `motion-safe:` for one-offs.
- Interface text: plain language, sentence case. Buttons name their action ("Download .conf"). Errors say what went wrong and how to fix it.

### Commits

- One short line, about 50 characters, on what changed: `Add HTTPS setting`.
- Add a body of a line or two only if the reason isn't obvious.

## Releases

1. Add user-visible changes to the topmost, unreleased section of [CHANGELOG.md](CHANGELOG.md). Don't edit released sections.
2. Push a `vX.Y.Z` tag on `main`. CI builds the release and uses that section as the release notes; it is also compiled into the binary.

Never move or delete a pushed tag.
