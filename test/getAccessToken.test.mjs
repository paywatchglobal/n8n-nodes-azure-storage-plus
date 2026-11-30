// Runs against the build output: `npm test` builds first.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, constants, generateKeyPairSync, verify, X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { buildClientAssertion, getAccessToken } = require('../dist/nodes/AzureStoragePlus/GenericFunctions.js');

const TENANT = '00000000-0000-0000-0000-00000000000a';

let dir;
let certPem;
let keyPem;
let otherKeyPem;

function selfSignedCert(name) {
	execFileSync('openssl', [
		'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${name}`,
		'-keyout', join(dir, `${name}.key`), '-out', join(dir, `${name}.crt`),
	], { stdio: 'ignore' });
	return { cert: readFileSync(join(dir, `${name}.crt`), 'utf8'), key: readFileSync(join(dir, `${name}.key`), 'utf8') };
}

const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

function fakeContext(credentials, calls, tokenFor = (form) => `token-for-${form.get('client_id')}-${calls.length}`) {
	return {
		getCredentials: async () => credentials,
		getNode: () => ({ name: 'Azure Storage Plus', type: 'azureStoragePlus', typeVersion: 1, parameters: {} }),
		helpers: {
			httpRequest: async (options) => {
				const form = new URLSearchParams(options.body);
				calls.push({ url: options.url, form });
				return { access_token: tokenFor(form), expires_in: '3599' };
			},
		},
	};
}

before(() => {
	dir = mkdtempSync(join(tmpdir(), 'asp-test-'));
	({ cert: certPem, key: keyPem } = selfSignedCert('app'));
	({ key: otherKeyPem } = selfSignedCert('other'));
});
after(() => rmSync(dir, { recursive: true, force: true }));

describe('buildClientAssertion', () => {
	it('signs a PS256 JWT with the certificate thumbprint and Entra claims', () => {
		const now = Date.UTC(2026, 10, 30, 12, 0, 0);
		const jwt = buildClientAssertion({ tenantId: TENANT, clientId: 'app-1', certificatePem: certPem, privateKeyPem: keyPem, now });
		const [h, p, s] = jwt.split('.');
		const header = decode(h);
		const payload = decode(p);

		assert.equal(header.alg, 'PS256');
		assert.equal(header['x5t#S256'], createHash('sha256').update(new X509Certificate(certPem).raw).digest('base64url'));
		assert.equal(payload.aud, `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`);
		assert.equal(payload.iss, 'app-1');
		assert.equal(payload.sub, 'app-1');
		assert.equal(payload.nbf, now / 1000);
		assert.equal(payload.exp, now / 1000 + 600);
		assert.ok(payload.jti);

		const ok = verify('sha256', Buffer.from(`${h}.${p}`), {
			key: createPublicKey(certPem),
			padding: constants.RSA_PKCS1_PSS_PADDING,
			saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
		}, Buffer.from(s, 'base64url'));
		assert.ok(ok, 'signature verifies with the certificate public key');
	});

	it('rejects a private key that does not belong to the certificate', () => {
		assert.throws(
			() => buildClientAssertion({ tenantId: TENANT, clientId: 'a', certificatePem: certPem, privateKeyPem: otherKeyPem }),
			/does not belong to the certificate/,
		);
	});

	it('accepts an encrypted private key with its passphrase', () => {
		const encrypted = execFileSync('openssl', ['pkcs8', '-topk8', '-v2', 'aes-256-cbc', '-passout', 'pass:s3cret', '-in', join(dir, 'app.key')]).toString();
		assert.ok(buildClientAssertion({ tenantId: TENANT, clientId: 'a', certificatePem: certPem, privateKeyPem: encrypted, privateKeyPassphrase: 's3cret' }));
	});

	it('rejects a non-RSA key', () => {
		const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
		assert.throws(
			() => buildClientAssertion({ tenantId: TENANT, clientId: 'a', certificatePem: certPem, privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) }),
			/RSA/,
		);
	});
});

describe('getAccessToken', () => {
	it('uses the client secret for credentials saved before 0.3.0 (no authMethod)', async () => {
		const calls = [];
		await getAccessToken(fakeContext({ tenantId: TENANT, clientId: 'legacy', clientSecret: 'shh' }, calls));
		assert.equal(calls[0].form.get('client_secret'), 'shh');
		assert.equal(calls[0].form.get('client_assertion'), null);
		assert.equal(calls[0].form.get('scope'), 'https://storage.azure.com/.default');
	});

	it('sends a client assertion and no secret for certificate credentials', async () => {
		const calls = [];
		await getAccessToken(fakeContext({ tenantId: TENANT, clientId: 'cert-app', authMethod: 'certificate', certificate: certPem, privateKey: keyPem, clientSecret: 'stale' }, calls));
		assert.equal(calls[0].form.get('client_secret'), null);
		assert.equal(calls[0].form.get('client_assertion_type'), 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
		assert.equal(decode(calls[0].form.get('client_assertion').split('.')[1]).iss, 'cert-app');
	});

	it('keeps a separate token per credential and reuses it within one credential', async () => {
		const calls = [];
		const a = { tenantId: TENANT, clientId: 'cache-a', clientSecret: 'a' };
		const b = { tenantId: TENANT, clientId: 'cache-b', clientSecret: 'b' };
		const tokenA = await getAccessToken(fakeContext(a, calls));
		const tokenB = await getAccessToken(fakeContext(b, calls));
		const tokenA2 = await getAccessToken(fakeContext(a, calls));
		assert.notEqual(tokenA, tokenB, 'credential B must not receive credential A\'s token');
		assert.equal(tokenA2, tokenA);
		assert.equal(calls.length, 2);
	});

	it('fetches a new token when a credential\'s secret changes', async () => {
		const calls = [];
		await getAccessToken(fakeContext({ tenantId: TENANT, clientId: 'rotated', clientSecret: 'old' }, calls));
		await getAccessToken(fakeContext({ tenantId: TENANT, clientId: 'rotated', clientSecret: 'new' }, calls));
		assert.equal(calls.length, 2);
		assert.equal(calls[1].form.get('client_secret'), 'new');
	});

	it('fails before any network call when the certificate is unusable', async () => {
		const calls = [];
		await assert.rejects(
			getAccessToken(fakeContext({ tenantId: TENANT, clientId: 'bad', authMethod: 'certificate', certificate: certPem, privateKey: otherKeyPem }, calls)),
			/certificate credential is not usable: The private key does not belong/,
		);
		assert.equal(calls.length, 0);
	});
});
