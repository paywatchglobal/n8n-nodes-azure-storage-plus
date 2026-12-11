// Runs against the build output: `npm test` builds first.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const bindings = require('../dist/nodes/shared/bindings.js');
const { setCredentialFactoryForTests } = require('../dist/nodes/shared/workloadIdentity.js');
const { getStorageAccess } = require('../dist/nodes/AzureStoragePlus/GenericFunctions.js');

const TENANT = '5f21906b-8b92-4bec-98c9-ef37d3b75c0d';
const EVERRISE = '11111111-1111-4111-8111-111111111111';
const MULTI = '22222222-2222-4222-8222-222222222222';
const SFTP = 'https://sftppaywatchprod.blob.core.windows.net/';
const PROD = 'https://stpaywatchprod.blob.core.windows.net/';

const registry = {
	version: 1,
	tenantId: TENANT,
	identities: {
		n8n_everriseattendance: { clientId: EVERRISE, workflowIds: ['iA15iMEK0VVOYZbW'], blob: { endpoints: [SFTP] } },
		n8n_multi: {
			clientId: MULTI,
			workflowIds: ['wfMulti'],
			blob: { endpoints: [SFTP, PROD] },
			cosmos: { endpoints: ['https://cosmos-paywatch-prod-001.documents.azure.com:443/'] },
			graph: { anything: true }, // a resource type this package does not know: ignored
		},
		n8n_cosmosonly: {
			clientId: '33333333-3333-4333-8333-333333333333',
			workflowIds: ['wfCosmos'],
			cosmos: { endpoints: ['https://cosmos-paywatch-prod-001.documents.azure.com:443/'] },
		},
	},
};

let dir;
before(() => {
	dir = mkdtempSync(join(tmpdir(), 'wi-'));
	writeFileSync(join(dir, 'registry.json'), JSON.stringify(registry));
	writeFileSync(join(dir, 'token'), 'projected-sa-token\n');
	process.env.PAYWATCH_N8N_IDENTITY_BINDINGS_FILE = join(dir, 'registry.json');
	process.env.AZURE_FEDERATED_TOKEN_FILE = join(dir, 'token');
	delete process.env.AZURE_AUTHORITY_HOST;
});
after(() => rmSync(dir, { recursive: true, force: true }));
// Stand-in for WorkloadIdentityCredential: records how it was built and every token request.
let built;
let tokenRequests;
beforeEach(() => {
	built = [];
	tokenRequests = [];
	setCredentialFactoryForTests((options) => {
		built.push(options);
		return {
			getToken: async (scopes) => {
				tokenRequests.push({ clientId: options.clientId, scopes });
				return { token: `token-${options.clientId}`, expiresOnTimestamp: Date.now() + 3600_000 };
			},
		};
	});
});
after(() => setCredentialFactoryForTests());

function ctx({ identity, workflowId, storageAccount = '', calls = [], mode = 'paywatchWorkloadIdentity' }) {
	return {
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name, _i, fallback) =>
			name === 'authentication' ? mode : name === 'storageAccount' ? storageAccount : fallback,
		getCredentials: async (type) => {
			calls.push({ credentialType: type });
			return type === 'paywatchWorkloadIdentityApi'
				? { identity }
				: { storageAccountUrl: 'https://legacy.blob.core.windows.net/', tenantId: TENANT, clientId: 'c', clientSecret: 's' };
		},
		getWorkflow: () => ({ id: workflowId }),
		getNode: () => ({ name: 'Azure Storage Plus', type: 'azureStoragePlus', typeVersion: 1, parameters: {} }),
		helpers: {
			httpRequest: async (options) => {
				const form = new URLSearchParams(options.body);
				calls.push({ url: options.url, form });
				return { access_token: `token-${form.get('client_id')}-${form.get('scope')}`, expires_in: '3599' };
			},
		},
	};
}

describe('identity registry', () => {
	it('parses blob and cosmos grants and ignores unknown resource types', () => {
		const r = bindings.parseRegistry(registry);
		assert.deepEqual(r.identities.n8n_multi.blob.endpoints, [SFTP, PROD]);
		assert.equal(r.identities.n8n_multi.graph, undefined);
	});

	it('rejects a malformed blob endpoint', () => {
		const bad = structuredClone(registry);
		bad.identities.n8n_everriseattendance.blob.endpoints = ['https://evil.example.com/'];
		assert.throws(() => bindings.parseRegistry(bad), /invalid Blob Storage endpoint/);
	});

	it('rejects a workflow bound to two identities', () => {
		const bad = structuredClone(registry);
		bad.identities.n8n_multi.workflowIds.push('iA15iMEK0VVOYZbW');
		assert.throws(() => bindings.parseRegistry(bad), /bound to both/);
	});
});

describe('getStorageAccess (Paywatch Workload Identity)', () => {
	it('builds a workload identity credential for the bound identity, asking only for the storage scope', async () => {
		const calls = [];
		const access = await getStorageAccess(ctx({ identity: 'n8n_everriseattendance', workflowId: 'iA15iMEK0VVOYZbW', calls }));
		assert.equal(access.storageAccountUrl, 'https://sftppaywatchprod.blob.core.windows.net');
		assert.equal(access.token, `token-${EVERRISE}`);
		assert.deepEqual(built, [{ tenantId: TENANT, clientId: EVERRISE, tokenFilePath: join(dir, 'token') }]);
		assert.deepEqual(tokenRequests, [{ clientId: EVERRISE, scopes: ['https://storage.azure.com/.default'] }]);
		assert.ok(!calls.some((c) => c.credentialType === 'azureBlobStoragePlusApi'));
	});

	it('reuses one credential per identity', async () => {
		const c = ctx({ identity: 'n8n_everriseattendance', workflowId: 'iA15iMEK0VVOYZbW' });
		await getStorageAccess(c);
		await getStorageAccess(c);
		assert.equal(built.length, 1);
	});

	it('the scoped credential refuses any other token scope', async () => {
		const wi = require('../dist/nodes/shared/workloadIdentity.js');
		const auth = bindings.authorize(bindings.parseRegistry(registry), 'n8n_everriseattendance', 'iA15iMEK0VVOYZbW', 'blob');
		const cred = wi.getScopedCredential(auth, [wi.BLOB_SCOPE]);
		await assert.rejects(cred.getToken('https://graph.microsoft.com/.default'), /may not request token scope/);
		await assert.rejects(cred.getToken(wi.COSMOS_SCOPE), /may not request token scope/);
	});

	it('refuses a workflow that is not bound to the identity', async () => {
		await assert.rejects(
			getStorageAccess(ctx({ identity: 'n8n_everriseattendance', workflowId: 'someOtherWf' })),
			/not bound to identity n8n_everriseattendance/,
		);
	});

	it('refuses an unsaved workflow', async () => {
		await assert.rejects(getStorageAccess(ctx({ identity: 'n8n_everriseattendance', workflowId: undefined })), /saved workflow/);
	});

	it('refuses an identity that is not in the registry', async () => {
		await assert.rejects(getStorageAccess(ctx({ identity: 'n8n_nosuch', workflowId: 'x' })), /not in this instance's identity registry/);
	});

	it('refuses an identity without blob access', async () => {
		await assert.rejects(getStorageAccess(ctx({ identity: 'n8n_cosmosonly', workflowId: 'wfCosmos' })), /no Blob Storage access/);
	});

	it('requires a choice when several accounts are granted, and only accepts granted ones', async () => {
		await assert.rejects(getStorageAccess(ctx({ identity: 'n8n_multi', workflowId: 'wfMulti' })), /choose one/);
		await assert.rejects(
			getStorageAccess(ctx({ identity: 'n8n_multi', workflowId: 'wfMulti', storageAccount: 'https://other.blob.core.windows.net' })),
			/may not reach/,
		);
		const access = await getStorageAccess(ctx({ identity: 'n8n_multi', workflowId: 'wfMulti', storageAccount: 'https://STPAYWATCHPROD.blob.core.windows.net' }));
		assert.equal(access.storageAccountUrl, 'https://stpaywatchprod.blob.core.windows.net');
	});

	it('fails cleanly when the instance has no registry', async () => {
		const saved = process.env.PAYWATCH_N8N_IDENTITY_BINDINGS_FILE;
		delete process.env.PAYWATCH_N8N_IDENTITY_BINDINGS_FILE;
		try {
			await assert.rejects(getStorageAccess(ctx({ identity: 'n8n_everriseattendance', workflowId: 'iA15iMEK0VVOYZbW' })), /not configured/);
		} finally {
			process.env.PAYWATCH_N8N_IDENTITY_BINDINGS_FILE = saved;
		}
	});
});

describe('getStorageAccess (app registration)', () => {
	it('keeps using the app registration credential for nodes saved before 0.4.0', async () => {
		const calls = [];
		const access = await getStorageAccess(ctx({ mode: 'appRegistration', calls }));
		assert.equal(access.storageAccountUrl, 'https://legacy.blob.core.windows.net');
		assert.ok(calls.some((c) => c.credentialType === 'azureBlobStoragePlusApi'));
		assert.ok(!calls.some((c) => c.credentialType === 'paywatchWorkloadIdentityApi'));
	});
});
