# Changelog

## 0.4.1

- Workload identity is now documented and labelled generically (**Workload Identity (Workflow-Bound)**); the credential type name `paywatchWorkloadIdentityApi` is unchanged, so saved credentials keep working.
- **Breaking for operators:** the registry path is read from `N8N_WORKLOAD_IDENTITY_REGISTRY_FILE` (was `PAYWATCH_N8N_IDENTITY_BINDINGS_FILE`). Set the new variable before upgrading.
- Identity names are no longer restricted to an `n8n_` prefix: any name matching `[A-Za-z0-9][A-Za-z0-9_.-]{0,127}`.
- The registry accepts `mail` grants (`{ "mailboxes": [...] }`) for mail nodes; this package ignores them.
- Error messages no longer include the registry file path.
- README: security model for workload identity.
- Tests use placeholder data only.

## 0.4.0

- **Paywatch Workload Identity** authentication: a new **Authentication** parameter on the node (App Registration, Paywatch Workload Identity). The workload identity mode uses the n8n pod's federated token through `@azure/identity`, and only for a workflow that the identity registry binds to the credential's identity, against a storage account granted to it, with the storage token scope only. Existing nodes have no Authentication value and keep using their app registration.
- New credential type `paywatchWorkloadIdentityApi`, shared with `@paywatchglobal/n8n-nodes-azure-cosmos-plus` (identical `nodes/shared/` code).
- Generate SAS URL and Copy use the same storage access path as every other operation.
- New runtime dependencies: `@azure/identity`, `@azure/core-auth`.

## 0.3.0

- Certificate authentication: the credential has an **Authentication** choice (Client Secret, Certificate). Certificate signs a PS256 client assertion with the app registration's certificate. Existing credentials keep using their client secret with no change.
- Fix: access tokens are cached per credential. Before, one token was cached for the whole n8n process, so a second Azure Storage Plus credential could run with the first credential's token, acting as the wrong app registration until it expired.
- Tests (`npm test`, `node:test`) for the client assertion and the token cache, run in CI.
- Tooling: `@n8n/node-cli` 0.58.8, ESLint 10, TypeScript 6.0.3, prettier 3.10.1, `n8n-workflow` (dev/peer) 2.49.6. `tsconfig` moves to `module`/`moduleResolution` `node16` (TypeScript 6 deprecates and 7 removes `node10`); the build output is still CommonJS. TypeScript 7 is held back: `typescript-eslint` 8.70, bundled by `@n8n/node-cli`, cannot load its native compiler yet.
- Removed the unused `release-it` dev dependency; releases are published by the GitHub release workflow (`publish.yml`).
- Node metadata for the new lint rules: categories *Data & Storage* and *Development*, themed icon, homepage URL.

## 0.2.0

- Generate SAS URL blob action (user-delegation SAS).
