# Explicit candidate acceptance — 2026-12-15

Parent dccf3d12662630a476700c2f683e59fdeab52ac4; historical Actions run 49541619506.
The old typed renderer failed 58 payload comparisons, while the candidate's
native-rendered reference matched all compared fields in 1601 records with
zero timestamp delta and zero missing or duplicate records. The previous
combined job was red because the default legacy return code was retained.

This change adds an explicit opt-in native-rendered acceptance mode. The
default legacy-typed mode and its original predicate remain unchanged. Both
results remain in the JSON report. The candidate gate requires exact integer
record counts, zero missing/duplicate records, zero mismatches, zero tick
delta, all 1601 timestamps equal to raw headers, no unresolved payloads,
and successful product projection. It fails closed on incomplete or malformed
reports. The isolated engineering workflow selects native-rendered mode;
the commercial workflows and production/contest branches are untouched.

Local Python 3.13.5: 7 candidate gate unit tests and 9 native XML tests passed
(16/16). Native XML files were checked against published Git blob IDs.
The full comparator and integration are not locally verified; run Windows CI.
This is pinned-fixture field validation, not a claim of complete XML equivalence
or independent product certification.
