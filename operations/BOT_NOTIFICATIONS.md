# Learning and trade notifications

The existing learning worker records prospective 60-minute forecasts, scores later sampled quotes, and reviews models against later-session validation data. A model may reorder only already approved, signal-qualified products after its validation gates pass; it cannot expand budgets, products, session hours or exit rules. Keep the baseline when candidates do not pass. Forecast accuracy is not trading profitability.

## ntfy reporting (installed December 8, 2026)
Apply `bot-learning-notifications.sql` once. It installs private reporting-only functions and a once-per-minute cron. Existing ntfy configuration is reused without disclosing the topic. No incoming ntfy command or financial action is added.

- Once per New York weekday, during 10:05–16:15, send a learning/engine summary. It identifies cap/funding blocks, managed positions, pending orders, model state and stale worker timestamps.
- Notify new FILLED records from the live engine history. Historical records are seeded, not replayed.
- Amounts in these alerts are reconciled engine records; Coinbase statements remain authoritative, including rounding. Unmanaged holdings such as the separate VTI purchase are excluded.
- Database unique keys deduplicate each broker order ID and each daily summary. A transaction advisory lock prevents concurrent emitters.
- HTTP acceptance is recorded separately from phone delivery. Missing/error responses are not retried automatically, avoiding duplicate notifications. Inspect the private outbox for errors.
- Only a tracker view action is sent. No feedback button or message can place or approve an order.
- The existing learning and live-engine signed state are read only and unchanged by these functions.

Run `bot-learning-notifications.test.sql` for synthetic report, deduplication, private-execution and financial/non-learning-mutation checks. The tests do not enqueue notifications. The first actual daily report was separately queued after tests. This does not establish phone receipt, model profitability, an active learned model, or a new trading allowance.
