# December 8 additional $2 allowance

Owner explicitly chose $2 additional cumulative buying allowance in $1 buys, using existing cash and keeping investments. This is a distinct receipt, not a replacement of the November 25 $2 amendment. Lifetime ceiling becomes $6 only with both exact portfolio-bound signed records.

The new authorizeAdditionalAllowance method verifies the original plan, active state, no unresolved order or loss pause, $4 already spent, scoped Trade permission, at least $2 of account USD, all corporate execution audit checks and a fresh balance recheck. It writes once through the signed compare-and-swap store. Repeated requests with the same exact fixed authorization return already_applied. It preserves bot cash, reserves, unsettled proceeds, prior spending, positions, history and the original approval. It does not submit an order or transfer funds. It does not import VTI into the bot or change entry signals, sessions, corporate selection, $1 sizing or sampled 5% exits.

The HMAC-authenticated worker endpoint uses increase=additional-two-dec8 and a separately bound owner signature. Only the exact December 8 identifier, $2 increment and $6 ceiling are accepted. Keys remain in existing Vault/server configuration. No new credential is created.

The database migration replaces the old standalone $5 absolute guard with $6 and preserves the stronger receipt-specific guard: $2 without the first amendment, $4 with it, $6 only with the exact second receipt. Copied-constraint tests reject altered receipts, missing parents and spending above the cap. The migration never edits signed production JSON.

Settlement remains independently required. Brokerage available USD alone is not evidence that proceeds settled. With zero bot cash and unverified proceeds, adding this allowance cannot trigger a buy. Owner must verify settlement details in Coinbase before using the existing settlement confirmation UI. Confirming settlement does not change the cap. Small rounding differences in historical recorded proceeds remain conservative, not fabricated gains.

Trading setup now explains concrete blockers separately from the last historical engine event. Reporting does not alter orders or the ledger. Learning still retains the baseline until forward validation passes; no profit guarantee is made.
