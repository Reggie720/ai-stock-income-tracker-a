# Holding journal (reporting only)

Installed December 8, 2026. No new broker orders, trading-limit changes or exit-rule changes are made by these migrations.

- Capture retained real sampled quotes for positions in the existing signed live-engine ledger every five minutes.
- Preserve entry identity, sampled time, share price, managed quantity and recorded cost in a private RLS table. Deduplicate by entry order and quote time.
- Compute calendar holding time to first sale or current time, observed high/low, latest sampled valuation and change from cost.
- Never fabricate missing historical prices. The initial sample archive starts with retained provider history available on installation, not the original purchase date. No post-sale samples are included in a sold entry's journal.
- Calendar hours include closed markets. Sampled marks are not executable quotes, confirmed profit or a full accounting ledger.
- VTI was separately purchased and is excluded from the existing bot ledger; it has not been authorized for automatic exits.
- Send one deduplicated weekday ntfy holding summary after 10:10 New York time. HTTP acceptance is not phone receipt.
- No inbound ntfy message can authorize execution.

Files: apply the combined migration once, then run the reporting-only SQL checks.

The owner authorized an additional $2 total in $1 entries on December 8, 2026. This reporting deployment does NOT activate that allowance: the revised live plan, exact exit trigger for requested quick rotation, signed engine amendments, broker funding and implementation checks are still separate. The existing $4 cumulative cap and sampled 5% exits remain unchanged. Stock sale proceeds need verified settlement before reuse. Increasing trade size does not improve the model's training labels, and no strategy guarantees continuous gains.
