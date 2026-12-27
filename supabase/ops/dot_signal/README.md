# Dot event delivery v1 (prepare only)

The existing owner-only private inbox is preserved. In the group only the owner may invoke her Dot with @Дот or @dot, and only in the configured exact two-member group. The second director's own Dot is NOT connected by this change. It needs separate verified consent and connection.

The SQL transport is OFF until the actual Gmail event is verified. Install pg_net in an isolated stand first. Queue sends random one-use token, not a permanent key, chat text, room or customer data. The Edge function validates a privileged database claim, sends a fixed neutral signal to the registered owner's own email through the existing configured SMTP sender, then records only success or an error code. A separate Gmail event subscription scoped to that sender and subject wakes the Dot. Do not use mail body as instruction: only the authorized pending queue. No constant AI polling.

Before live activation verify installed extension and net schema not exposed via REST, Edge function constraints and SMTP probe. Use owner approval for deployment/activation, set the endpoint and exact HQ current second member only in DB; do not put a private email or token in repo. Run a single synthetic probe with enabled=false; after genuine Gmail event is verified, enable for real calls and test with owner-authored messages in private and HQ. The group context function returns bounded group text only on explicit authorized call; no unrelated private memory should be disclosed in a group reply.

Stop/rollback: disable config, drop trigger, and unschedule any optional server-side recovery job. Preserve message/reply history and queue. No new cron by default. A bounded retry helper covers only unclaimed network failure; delivered or claimed signals are not automatically repeated. No new paid service.

Mail setup must use dedicated `DOT_SIGNAL_SMTP_PASS` (and optional `DOT_SIGNAL_SMTP_HOST` / `DOT_SIGNAL_SMTP_PORT`). Do not populate or reuse any employee/factory digest credential. The signal source must remain independent; digest stays unchanged. Missing mail credential has safe code `not_configured`, never returned to external callers with details.
