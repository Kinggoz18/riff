-- A call's actual cost arrives after the call, on the provider's bill. `settle_at` is when a settling cost is looked up next
-- (null once it is reported or the estimate stands); `billing_json` is the bill behind a reported cost, line by line.
ALTER TABLE usage_entries ADD COLUMN settle_at TEXT;
ALTER TABLE usage_entries ADD COLUMN billing_json TEXT;
CREATE INDEX usage_settle_due ON usage_entries (settle_at, id) WHERE cost_source = 'settling';
