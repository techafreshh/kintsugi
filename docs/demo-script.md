# 90-second demo script

Target: about 70 seconds at normal pace. Screens: `/app/instances`, `/app/failures/:id`, `/app/approvals`.

Kintsugi repairs failing n8n workflows. First, onboarding: on `/app/instances`, connect an n8n instance and copy its signed error-hook URL.

Next, capture: a failed execution posts to the hook, Kintsugi stores the redacted failure, and the worker diagnoses the root cause and plans a minimal patch.

Then replay: the patched workflow runs in an isolated runner against captured cassettes; all five assertions pass with zero live outbound calls.

Next, approval: `/app/approvals` shows the diff, risk level, and replay report. Approve to publish the patched workflow to n8n.

When the next execution succeeds, Kintsugi marks the failure verified and records MTTR in the audit log.

If a publish misbehaves, one-click rollback republishes the snapshot version, so a bad fix is never worse than the break.
