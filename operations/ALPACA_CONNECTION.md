# Alpaca account connection

This adds a private account verification feature to the existing tracker. It does not implement Alpaca order submission or change Coinbase execution, budgets, holdings, scheduling or exits.

## Secure credential entry

In the existing Render web service Environment settings, preserve all existing variables and add only the matching pair:

| Account | Key ID variable | Secret variable |
| --- | --- | --- |
| Paper (simulated money) | ALPACA_PAPER_KEY_ID | ALPACA_PAPER_SECRET_KEY |
| Live (real money) | ALPACA_LIVE_KEY_ID | ALPACA_LIVE_SECRET_KEY |

Obtain each pair from the corresponding account in Alpaca. Do not rotate existing keys without checking other consumers. Enter credentials directly in Render; never send them to chat, the tracker page or GitHub. Save and deploy. Optional ALPACA_PAPER_ACCOUNT_ID / ALPACA_LIVE_ACCOUNT_ID pins the returned Alpaca account UUID; these are not the displayed brokerage account numbers.

In tracker Setup, select Check paper account or Check live account. The password-protected GET /api/alpaca/status?mode=paper|live route checks only /v2/account at the fixed matching Alpaca HTTPS host. It returns selected balances, account restriction flags and status, excluding account identity and secrets. It rejects redirects and does not return provider error bodies. No order or transfer endpoints exist in this integration.

Buying power may include brokerage margin calculations; it is not cash or an approved bot spending allowance. A verified account read does not establish that fractional trading or a particular order is eligible. A zero cash balance is not funded by adding credentials. Existing Coinbase funds and bot accounting stay in Coinbase.

## Remaining work before automatic Alpaca trading

- Verify real paper credentials and read account restrictions.
- Implement isolated durable Alpaca order ledger, exact bounded plan approval, client-order deduplication, fill reconciliation and broker eligibility checks.
- Test failure recovery and complete a paper end-to-end execution test.
- Verify live credentials, available cash and account eligibility separately.
- Activate only the exact approved broker-specific plan after testing. No transfer, deposit or expanded budget is implied by connection setup.

The user's December 8 additional $2 allowance in $1 buys has not been activated by this connection feature. No claim of profitable strategy or seconds trading is made.

Official references checked December 8, 2026:
- https://docs.alpaca.markets/us/docs/authentication
- https://docs.alpaca.markets/us/docs/working-with-account
