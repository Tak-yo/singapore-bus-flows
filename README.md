# singapore-bus-flows
DH Project tracking bus flows in SG


The August tab now supplements missing route geometry with archived
[sgbusdata](https://github.com/cheeaun/sgbusdata#attribution) service shapes.
September and October retain their existing route paths and fallback rendering.
The page remains self-contained. Original trip counts, stop data and existing
route geometry are unchanged.

Blue paths are existing geometry; teal paths are archived direct-service
candidates. Dashed amber paths are inferred network estimates, dotted purple
paths are partial, and dotted grey links have missing or schematic geometry.
OD trip counts do not establish the actual service or transfers passengers used.
Separate legs and geometry gaps remain visually distinct.

August originally had 323,585 directed origin-to-destination pairs without geometry:

| Result | Pairs |
| --- | ---: |
| Archived direct-service candidates | 310,292 |
| Network estimates | 9,976 |
| Partial path | 1 |
| Still missing | 3,316 |

Thus 3,317 August pairs still have missing or partial geometry; network estimates
are candidates, not confirmed itineraries. Detailed counts are in
route-repair-audit.json. Counts cover renderable directed pairs, excluding self
pairs and stops without usable coordinates.

Network estimates use consecutive archived anchors within 90 metres of the map
stop, at most two transfers at identical stop codes, and no implicit restart of
the same service direction. Paths must be at most 60 km and at most four times
the straight-line distance plus 2 km. Source snapshot and evidence are embedded
in the gzip/Base64 trip-route-repairs payload.

Validate with Node's built-in libraries:

```powershell
node --test tools/route-repair.test.cjs
node tools/smoke-route-page.mjs
node tools/audit-route-repair.mjs
```

The smoke check runs the inline page code with a minimal DOM and recording
canvas. It covers the August selection, route styles, partial Sentosa path and
unchanged September/October routing, but does not replace visual browser review.
The exhaustive August audit checks original payload hashes and every added path.
