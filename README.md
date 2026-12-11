# @paywatchglobal/n8n-nodes-azure-storage-plus

This is an n8n community node. It lets you use Azure Blob Storage in your n8n workflows, authenticating as a Microsoft Entra ID app registration (service principal) instead of a storage account key.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow automation platform.

[Installation](#installation)
[Operations](#operations)
[Credentials](#credentials)
[Compatibility](#compatibility)
[Usage](#usage)
[Resources](#resources)
[Version history](#version-history)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation.

## Operations

_List the operations supported by your node._

## Credentials

The node's **Authentication** parameter picks one of two credentials.

### Paywatch Workload Identity

For n8n running on Paywatch AKS. It uses the pod's workload identity, narrowed to one `n8n_*` workflow identity. The credential stores only the identity name: no secret and no client ID.

A token is issued only when the running workflow is bound to that identity in the identity registry, and only for the storage accounts granted to it. Both come from AKS-Terraform (`managed_identities/manifest/n8n_access.tf`, output `n8n_identity_bindings_json`), which the pods mount via `PAYWATCH_N8N_IDENTITY_BINDINGS_FILE`. The token is requested for `https://storage.azure.com/.default` only. Leave **Storage Account** empty when the identity has one granted account; otherwise give one of the granted account URLs.

Azure RBAC on the identity is set per container in the same Terraform file. **Generate SAS URL** needs `delegator = true` there.

The credential has no `authenticate` block, so it cannot be used from the generic HTTP Request node, which could not enforce the binding. The same credential type ships in `@paywatchglobal/n8n-nodes-azure-cosmos-plus`.

### App Registration

Create an **Azure Blob Storage Plus API** credential with the storage account URL, the tenant ID and the app registration's client ID, then pick how the app proves its identity:

| Authentication | Fields | Notes |
|---|---|---|
| Client Secret (default) | Client Secret | Credentials saved before 0.3.0 use this. |
| Certificate | Certificate (PEM), Private Key (PEM), optional passphrase | RSA only. Upload the certificate (public part) to the app registration under *Certificates & secrets*. The node signs a client assertion (PS256, `x5t#S256`); the private key never leaves n8n. |

The app registration needs a data-plane role on the storage account or container, for example *Storage Blob Data Reader* or *Storage Blob Data Contributor*. **Generate SAS URL** also needs *Storage Blob Delegator* on the account, because it signs with a user-delegation key.

Access tokens are cached per credential (tenant, client ID and secret or certificate), so different credentials in one n8n instance never share a token.

## Compatibility

_State the minimum n8n version, as well as which versions you test against. You can also include any known version incompatibility issues._

## Usage

_This is an optional section. Use it to help users with any difficult or confusing aspects of the node._

_By the time users are looking for community nodes, they probably already know n8n basics. But if you expect new users, you can link to the [Try it out](https://docs.n8n.io/try-it-out/) documentation to help them get started._

## Resources

* [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
* _Link to app/service documentation._

## Version history

See [CHANGELOG.md](CHANGELOG.md).
