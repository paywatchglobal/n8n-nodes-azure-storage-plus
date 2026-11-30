# Changelog

## 0.3.0

- Certificate authentication: the credential has an **Authentication** choice (Client Secret, Certificate). Certificate signs a PS256 client assertion with the app registration's certificate. Existing credentials keep using their client secret with no change.
- Fix: access tokens are cached per credential. Before, one token was cached for the whole n8n process, so a second Azure Storage Plus credential could run with the first credential's token, acting as the wrong app registration until it expired.
- Tests (`npm test`, `node:test`) for the client assertion and the token cache, run in CI.

## 0.2.0

- Generate SAS URL blob action (user-delegation SAS).
