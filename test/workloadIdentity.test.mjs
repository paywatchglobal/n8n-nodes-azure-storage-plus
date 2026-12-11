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

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const SINGLE = '11111111-1111-4111-8111-111111111111';
const MULTI = '22222222-2222-4222-8222-222222222222';
const FILES = 'https://contosofiles.blob.core.windows.net/';
const ARCHIVE = 'https://contosoarchive.blob.core.windows.net/';

const registry = {
	version: 1,
	tenantId: TENANT,
	identities: {
		'timesheet-import': { clientId: SINGLE, workflowIds: ['wfTimesheet0001'], blob: { endpoints: [FILES] } },
		'multi-account': {
			clientId: MULTI,
			workflowIds: ['wfMulti'],
			blob: { endpoints: [FILES, ARCHIVE] },
			cosmos: { endpoints: ['https://contoso-db.documents.azure.com:443/'] },
			futureResource: { anything: true }, // a resource type this package does not know: ignored
		},
		'cosmos-only': {
			clientId: '33333333-3333-4333-8333-333333333333',
			workflowIds: ['wfCosmos'],
			cosmos: { endpoints: ['https://contoso-db.documents.azure.com:443/'] },
		},
	},
};

let dir;
before(() => {
	dir = mkdtempSync(join(tmpdir(), 'wi-'));
	writeFileSync(join(dir, 'registry.json'), JSON.stringify(registry));
	writeFileSync(join(dir, 'token'), 'projected-sa-token\n');
	process.env.N8N_WORKLOAD_IDENTITY_REGISTRY_FILE = join(dir, 'registry.json');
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
		assert.deepEqual(r.identities['multi-account'].blob.endpoints, [FILES, ARCHIVE]);
		assert.equal(r.identities['multi-account'].futureResource, undefined);
	});

	it('rejects a malformed blob endpoint', () => {
		const bad = structuredClone(registry);
		bad.identities['timesheet-import'].blob.endpoints = ['https://evil.example.com/'];
		assert.throws(() => bindings.parseRegistry(bad), /invalid Blob Storage entry/);
	});

	it('rejects a workflow bound to two identities', () => {
		const bad = structuredClone(registry);
		bad.identities['multi-account'].workflowIds.push('wfTimesheet0001');
		assert.throws(() => bindings.parseRegistry(bad), /bound to both/);
	});
});

describe('mail grants', () => {
	it('parses mailboxes and authorizes only granted ones, case-insensitively', () => {
		const reg = structuredClone(registry);
		reg.identities['timesheet-import'].mail = { mailboxes: ['reports@contoso.example'] };
		const r = bindings.parseRegistry(reg);
		const auth = bindings.authorize(r, 'timesheet-import', 'wfTimesheet0001', 'mail');
		assert.equal(bindings.resolveEndpoint(auth, 'Reports@Contoso.Example'), 'reports@contoso.example');
		assert.equal(bindings.resolveEndpoint(auth), 'reports@contoso.example');
		assert.throws(() => bindings.resolveEndpoint(auth, 'ceo@contoso.example'), /may not use/);
	});

	it('rejects a malformed mailbox and an identity without mail', () => {
		const reg = structuredClone(registry);
		reg.identities['timesheet-import'].mail = { mailboxes: ['Not An Address'] };
		assert.throws(() => bindings.parseRegistry(reg), /invalid Mail entry/);
		assert.throws(
			() => bindings.authorize(bindings.parseRegistry(registry), 'timesheet-import', 'wfTimesheet0001', 'mail'),
			/no Mail access/,
		);
	});

	it('refuses identity names that could reach the prototype', () => {
		const reg = structuredClone(registry);
		reg.identities.__proto__x = reg.identities['timesheet-import'];
		assert.throws(() => bindings.parseRegistry(reg), /Invalid identity name/);
		assert.throws(
			() => bindings.authorize(bindings.parseRegistry(registry), 'constructor', 'wfTimesheet0001', 'blob'),
			/not in this instance's identity registry/,
		);
	});
});

describe('getStorageAccess (workload identity)', () => {
	it('builds a workload identity credential for the bound identity, asking only for the storage scope', async () => {
		const calls = [];
		const access = await getStorageAccess(ctx({ identity: 'timesheet-import', workflowId: 'wfTimesheet0001', calls }));
		assert.equal(access.storageAccountUrl, 'https://contosofiles.blob.core.windows.net');
		assert.equal(access.token, `token-${SINGLE}`);
		assert.deepEqual(built, [{ tenantId: TENANT, clientId: SINGLE, tokenFilePath: join(dir, 'token') }]);
		assert.deepEqual(tokenRequests, [{ clientId: SINGLE, scopes: ['https://storage.azure.com/.default'] }]);
		assert.ok(!calls.some((c) => c.credentialType === 'azureBlobStoragePlusApi'));
	});

	it('reuses one credential per identity', async () => {
		const c = ctx({ identity: 'timesheet-import', workflowId: 'wfTimesheet0001' });
		await getStorageAccess(c);
		await getStorageAccess(c);
		assert.equal(built.length, 1);
	});

	it('the scoped credential refuses any other token scope', async () => {
		const wi = require('../dist/nodes/shared/workloadIdentity.js');
		const auth = bindings.authorize(bindings.parseRegistry(registry), 'timesheet-import', 'wfTimesheet0001', 'blob');
		const cred = wi.getScopedCredential(auth, [wi.BLOB_SCOPE]);
		await assert.rejects(cred.getToken('https://graph.microsoft.com/.default'), /may not request token scope/);
		await assert.rejects(cred.getToken(wi.COSMOS_SCOPE), /may not request token scope/);
	});

	it('refuses a workflow that is not bound to the identity', async () => {
		await assert.rejects(
			getStorageAccess(ctx({ identity: 'timesheet-import', workflowId: 'someOtherWf' })),
			/not bound to identity timesheet-import/,
		);
	});

	it('refuses an unsaved workflow', async () => {
		await assert.rejects(getStorageAccess(ctx({ identity: 'timesheet-import', workflowId: undefined })), /saved workflow/);
	});

	it('refuses an identity that is not in the registry', async () => {
		await assert.rejects(getStorageAccess(ctx({ identity: 'no-such-identity', workflowId: 'x' })), /not in this instance's identity registry/);
	});

	it('refuses an identity without blob access', async () => {
		await assert.rejects(getStorageAccess(ctx({ identity: 'cosmos-only', workflowId: 'wfCosmos' })), /no Blob Storage access/);
	});

	it('requires a choice when several accounts are granted, and only accepts granted ones', async () => {
		await assert.rejects(getStorageAccess(ctx({ identity: 'multi-account', workflowId: 'wfMulti' })), /choose one/);
		await assert.rejects(
			getStorageAccess(ctx({ identity: 'multi-account', workflowId: 'wfMulti', storageAccount: 'https://other.blob.core.windows.net' })),
			/may not use/,
		);
		const access = await getStorageAccess(ctx({ identity: 'multi-account', workflowId: 'wfMulti', storageAccount: 'https://CONTOSOARCHIVE.blob.core.windows.net' }));
		assert.equal(access.storageAccountUrl, 'https://contosoarchive.blob.core.windows.net');
	});

	it('fails cleanly when the instance has no registry', async () => {
		const saved = process.env.N8N_WORKLOAD_IDENTITY_REGISTRY_FILE;
		delete process.env.N8N_WORKLOAD_IDENTITY_REGISTRY_FILE;
		try {
			await assert.rejects(getStorageAccess(ctx({ identity: 'timesheet-import', workflowId: 'wfTimesheet0001' })), /not configured/);
		} finally {
			process.env.N8N_WORKLOAD_IDENTITY_REGISTRY_FILE = saved;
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
