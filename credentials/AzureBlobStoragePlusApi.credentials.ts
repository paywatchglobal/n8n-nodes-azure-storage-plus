import type { ICredentialType, INodeProperties } from 'n8n-workflow';

export class AzureBlobStoragePlusApi implements ICredentialType {
	name = 'azureBlobStoragePlusApi';

	displayName = 'Azure Blob Storage Plus API';

	icon = { light: 'file:azureStorage.svg', dark: 'file:azureStorage.svg' } as const;

	documentationUrl =
		'https://learn.microsoft.com/en-us/azure/storage/blobs/storage-blobs-introduction';

	properties: INodeProperties[] = [
		{
			displayName: 'Storage Account URL',
			name: 'storageAccountUrl',
			type: 'string',
			default: '',
			required: true,
			placeholder: 'e.g. https://myaccount.blob.core.windows.net',
			description: 'The URL of your Azure Blob Storage account',
		},
		{
			displayName: 'Tenant ID',
			name: 'tenantId',
			type: 'string',
			default: '',
			required: true,
			description: 'The Azure AD / Microsoft Entra tenant ID',
		},
		{
			displayName: 'Client ID',
			name: 'clientId',
			type: 'string',
			default: '',
			required: true,
			description: 'The Application (client) ID from the app registration',
		},
		{
			displayName: 'Authentication',
			name: 'authMethod',
			type: 'options',
			options: [
				{
					name: 'Client Secret',
					value: 'clientSecret',
				},
				{
					name: 'Certificate',
					value: 'certificate',
				},
			],
			// Credentials saved before 0.3.0 have no authMethod and keep using the secret.
			default: 'clientSecret',
			description: 'How the app registration proves its identity to Microsoft Entra ID',
		},
		{
			displayName: 'Client Secret',
			name: 'clientSecret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			displayOptions: { show: { authMethod: ['clientSecret'] } },
			description: 'The client secret from the app registration',
		},
		{
			displayName: 'Certificate (PEM)',
			name: 'certificate',
			type: 'string',
			typeOptions: { rows: 4, password: true },
			default: '',
			required: true,
			displayOptions: { show: { authMethod: ['certificate'] } },
			placeholder: '-----BEGIN CERTIFICATE-----',
			description:
				'The public certificate uploaded to the app registration (Certificates & secrets). RSA only.',
		},
		{
			displayName: 'Private Key (PEM)',
			name: 'privateKey',
			type: 'string',
			typeOptions: { rows: 4, password: true },
			default: '',
			required: true,
			displayOptions: { show: { authMethod: ['certificate'] } },
			placeholder: '-----BEGIN PRIVATE KEY-----',
			description: "The certificate's RSA private key (PKCS#8 or PKCS#1)",
		},
		{
			displayName: 'Private Key Passphrase',
			name: 'privateKeyPassphrase',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			displayOptions: { show: { authMethod: ['certificate'] } },
			description: 'Only needed when the private key is encrypted',
		},
	];
}
