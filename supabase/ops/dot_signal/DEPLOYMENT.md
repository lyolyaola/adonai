# DOT-SIGNAL-V1 — controlled deployment, 2026-12-27

Owner approved deployment with transport disabled and one empty mail probe. Base code e16880456c7c6571f018a8e19a264aaaf858d730, 18/18 SQL and 8/8 Edge tests rerun; no main or unrelated module changes.

- 20261227151746 `dot_signal_pg_net_extension`: pg_net 0.20.4, installed in extensions. REST rejected net and app_private schemas with PGRST106 (only public and graphql_public exposed).
- 20261227152142 `dot_signal_event_transport`: exact prepare.sql. Confirmed one trigger, RLS and no direct authenticated queue access, service-role-only claim/result. Transport remains disabled.
- Edge dot-signal v1, exact four source files confirmed, malformed signal rejected HTTP 401.
- One synthetic probe (2026-12-27 15:22 UTC) was claimed by Edge but mail delivery failed HTTP 502. No sent_at, no actual chat message queued, no confirmed inbox delivery. Existing digest last_stop is not_configured. Mail credentials require separate setup; do not enable transport or retry without verifying the sender and explicit approval.
- No chat texts in mail; do not grant personal-agent access to other members based on this deployment. No other users added.

Rollback: disable config immediately; use rollback.sql only when removing the transport after verifying no pending calls. Leave the managed pg_net extension installed unless separately confirmed safe to remove.
