# Capture integrity and workflow runtime upgrade — 2026-12-15

Parent 9db957d477e576fe16d26c25f4b4526f8c4f8484; Windows reference run 49542597476 passed.
The isolated engineering workflow pins the verified commits of actions/checkout
and actions/setup-python v6 using Node 24, checked against the official action
metadata. Python and reference fixture versions and acceptance criteria are
unchanged. A new verifier checks the exact six-file capture against the manifest,
the expected fixture identity, and the full running revision. It rejects
duplicate JSON keys, unexpected files, oversized files and byte changes.

Local Python 3.13.5: 10/10 synthetic integrity tests passed. The new verifier
is limited to a trusted, completed run directory; this is not a digital
signature, proof of source authenticity, or an atomic filesystem snapshot.
The manifest is logged after verification. No additional artifact upload is
enabled, because the account's available artifact storage allowance is not
verified. This does not preserve the raw capture after runner disposal.
No changes to the product parser, commercial branch or acceptance threshold.
Windows integration result must be checked separately.
