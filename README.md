# singapore-bus-flows
DH Project tracking bus flows in SG

Route repair data is embedded in `index.html` as the gzip/Base64 `trip-route-repairs`
payload. The original stop, trip-count and route-geometry payloads are unchanged.
The supplied Singapore-Bus-Route-Repair.json contains the archived
[sgbusdata](https://github.com/cheeaun/sgbusdata#attribution) shapes, month-specific
stop anchors, audited seeds and source commits. The page remains self-contained.

Existing paths are blue, archived direct-service candidates teal, network
estimates dashed amber, partial paths dotted purple, and missing/schematic links
dotted grey. Trip counts do not establish which service or transfers were used.
Separate legs and gaps are drawn separately, including the incomplete Sentosa
approach and the audited terminal-reboarding alternative.

Additional network estimates use consecutive archived anchors within 90 metres of
the map stop, at most two transfers at identical stop codes, and no implicit
restart of the same service direction. Paths must be at most 60 km and at most
four times the straight-line distance plus 2 km. These estimates supplement the
supplied direct candidates and seeds; they are not confirmed passenger itineraries.

The exhaustive audit covers every directed renderable OD pair, excluding self
pairs and stops without usable coordinates. Counts are pair-months, so a pair
appearing in multiple months is counted once per month:

| Month | Originally missing | Direct candidates added | Estimates added | Partial paths added | Still missing |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2026-08 | 323,585 | 310,292 | 9,976 | 1 | 3,316 |
| 2026-09 | 320,880 | 308,740 | 9,535 | 1 | 2,604 |
| 2026-10 | 325,029 | 308,990 | 13,017 | 1 | 3,021 |

Detailed results are in `route-repair-audit.json`. Some pairs have geometry in one
month and a fallback in another, so unique repaired and fallback counts overlap.

To update the embedded repair payload and engine from the supplied source file:

```powershell
node tools/apply-route-repair.mjs 'C:\path\to\Singapore-Bus-Route-Repair.json'
```

Validation uses Node's built-in libraries:

```powershell
node --test tools/route-repair.test.cjs
node tools/smoke-route-page.mjs
node tools/audit-route-repair.mjs
```

The smoke check executes the actual inline page code with a minimal DOM and a
recording canvas. It verifies loading, selection, route styles and month changes;
it does not replace a visual browser review. The exhaustive audit checks original
payload hashes, reproduces the original missing counts and validates every added
path's coordinates and evidence category.
