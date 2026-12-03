# Opening pre-registration

The opening commitments were created at 23:41:47 UTC on 2 December 2026. `openings-commitment.json` pins the byte SHA-256 and count of each pool. Development and validation are present here. Held-out and reserve sequences and their generator seeds are in `/tmp/crjm-atari-dec/arena-sealed`, outside the checkout. Preserve a private backup there or pass its new location to the CLI.

Families use the colored board after the fourth ply, canonical under all eight square symmetries. Each pool excludes previous families and duplicate final boards across all pools. The generator cycles through depths of 4–12 plies with uniform and contact-biased sampling, retains only legal nonterminal histories, and rejects any position from which either color can force a capture within three plies. A two-color pair reuses its exact move sequence and pair seed.

The validation pilot fixes the statistical sizing and CPU schedule. Record its plan digest before using either sealed pool. The primary pool has 2,048 families and the reserve has another 2,048, each shared across confrontation schedules. The slow profile takes a disjoint slice of the selected pool. Keep the configured opening commitment, engine manifests, the exact sample-size plan, and the raw match journals for the final report.

See the [arena runbook](../../../scripts/atari-go-matches/README.md).
