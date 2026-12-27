# OpenCode upgrade and migration guide

## Purpose

This guide explains how to check OpenCode versions and migrate LMMs-Lab Writer to a newer OpenCode release without losing the GUI start/connect workflow.

Writer currently pins `@opencode/client` to **2.6.7** in `apps/desktop/package.json`. The OpenCode CLI is installed separately on the user's machine. Keep the CLI and JavaScript client on the same exact version unless the release documentation explicitly says otherwise.

> The OpenCode HTTP API contains experimental routes. A newer CLI does not guarantee that the existing client contract is unchanged. Review the target release before upgrading.

## 1. Check the current installation

Run these commands from the repository root or from a directory containing an OpenCode project:

```bash
opencode --version
opencode service status
opencode debug paths state
npm view @opencode/cli version
npm view @opencode/client version
```

Also inspect:

- `apps/desktop/package.json` for the pinned `@opencode/client` version.
- `pnpm-lock.yaml` for the resolved client and transitive dependencies.
- `apps/desktop/src-tauri/src/commands/opencode.rs` for service discovery and authentication.

Do not print `service.json`, passwords, authorization headers, provider settings, or API keys. The shared service registration contains credentials and must only be read by the local backend.

## 2. Review the target release

Before selecting a version, read its release notes and migration documentation:

- [OpenCode API reference](https://opencode.ai/docs/build/api/)
- [OpenCode JavaScript client](https://opencode.ai/docs/build/client/)
- [OpenCode migration guide](https://opencode.ai/docs/migrate-v1/)
- [OpenCode changelog](https://opencode.ai/changelog)

Check especially:

- Server authentication and `/api/info` response fields.
- `service.json` registration fields: URL, version, PID, and password.
- Session list/create/remove and pagination cursors.
- Prompt input, attachments, and asynchronous response behavior.
- Message list response shape and pagination.
- Event names and the `event.data` envelope.
- Agent/model switching and model/provider catalogs.
- Forms, permissions, and their reply payloads.
- Plugin and configuration migration requirements.

## 3. Update the CLI and client together

Choose an exact target version, for example `X.Y.Z`, and install that version of the CLI using the official installation method. With npm:

```bash
npm install -g @opencode/cli@X.Y.Z
```

Then set the same exact version in `apps/desktop/package.json`:

```json
"@opencode/client": "X.Y.Z"
```

From the repository root, update the lockfile and dependencies:

```bash
pnpm install
pnpm install --frozen-lockfile
```

Use `@opencode/client`; do not substitute `@opencode-ai/sdk` or the transitional `@opencode-ai/sdk/v2` entrypoint.

## 4. Review the Writer integration

### Rust backend

Review `apps/desktop/src-tauri/src/commands/opencode.rs` for changes to:

- `ServiceRegistration` and `ServerInfo` deserialization.
- `/api/info` authentication and version/PID validation.
- `OpenCodeConnection` serialization. The frontend expects `baseUrl`, so keep `#[serde(rename_all = "camelCase")]`.
- Shared-service discovery through `opencode debug paths state` and `service.json`.

### TypeScript client and hook

Review:

- `apps/desktop/src/lib/opencode/client.ts`
- `apps/desktop/src/lib/opencode/types.ts`
- `apps/desktop/src/lib/opencode/use-opencode.ts`
- `apps/desktop/src/app/page.tsx` for AI commit-message generation

Verify session CRUD, message pagination, `session.prompt`, agent/model switching, `session.interrupt`, `event.subscribe`, forms, permissions, and model/provider listing. Update the UI adapters if the SDK types change.

## 5. Run automated validation

Use Node.js 24 or newer, as required by the workspace. Run:

```bash
pnpm --filter @lmms-lab/writer-desktop exec tsc --noEmit
pnpm test:ci
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
pnpm exec biome check apps/desktop/src/lib/opencode apps/desktop/src/components/opencode apps/desktop/src/app/page.tsx
pnpm --filter @lmms-lab/writer-desktop build
```

Also verify that the lockfile is consistent:

```bash
pnpm install --frozen-lockfile
```

## 6. Validate the GUI workflow

Test every connection path in the AI panel:

1. Automatic discovery of an already running shared service.
2. **Start OpenCode** when no compatible service exists.
3. **Connect to existing service** using the registered service.
4. **Connect by URL** with a standalone or remote server and its password.
5. Switching between LaTeX projects without showing sessions from the previous project.
6. Creating, selecting, and deleting sessions.
7. Sending text and image attachments, stopping execution, and receiving streamed responses.
8. Answering forms and permission requests.
9. Generating an AI commit message and confirming that the final assistant response is used.

Check the browser/WebView console and Rust logs for contract or authentication errors. Never include credentials in logs or bug reports.

## 7. Rollback

If the new release is incompatible:

1. Restore the previous `@opencode/client` version in `apps/desktop/package.json`.
2. Restore the previous lockfile state and run `pnpm install`.
3. Reinstall the previous compatible OpenCode CLI version.
4. Keep the existing `service.json`, OpenCode sessions, and project configuration unless a migration step explicitly requires otherwise.
5. Repeat the automated and GUI validation before reconnecting.

Do not delete OpenCode session data or user configuration as part of a rollback.

## Update policy

- Patch releases: usually a dependency update plus regression tests is sufficient, but verify the experimental API.
- Minor releases: review the API contract and update the Writer adapter if types or routes changed.
- Major releases: follow the official migration guide and plan a separate migration; do not update automatically.
- Keep exact versions pinned and test each target version before releasing it to users.
