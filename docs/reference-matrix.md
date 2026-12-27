# Reference shop controls

From the engine checkout with Node 24, `pnpm install --frozen-lockfile` and Playwright Chromium installed, run:

```sh
node src/reference-matrix.ts /path/to/ux-test-suite
```

Use the [reviewed suite](https://github.com/KroderDev/ux-test-suite/tree/d8d5f2e459c5cc0306e88c9d83e34b24706c234f). The argument is a local suite directory. The command creates its own loopback shop. It runs ten serial, independent browser sessions with synthetic shoppers, no provider and no inference. These are scripted controls for the shop and evaluator, not pilot measurements of agent behavior.

## Reading a run

Standard output is a single JSON object with `version: 1`, `kind: scripted-controls`, `suite_revision` and `cases`. Each case contains the coordinator's `variant`, a v1 `result`, an `evidence` map and `gaps` by check ID. Follow a finding's `observation_id` to `result.observations[].id`, then its `evidence_ref` into the map. Inspect the whole sequence for checks spanning several observations. States encode recognized visible labels, IDs, quantities and field values; `unknown` cannot establish success. Private files stay under `.runs` (owner-only directory). Do not publish the directory.

Exit zero means every clean run passed and every negative run produced a failure. Other outcomes, invalid inputs and execution errors give a nonzero exit. Check the findings as well as the exit code. Missing or unfamiliar evidence cannot establish a pass. A changed scenario or assertion invalidates the reviewed matrix; review both inputs and interpretations before updating the digest in `src/reference-evaluation.ts`.

## Observed on the reviewed checkout

The five-case revision was `bfd842ee6caa9653eec5e8acce4c297e9d3710d5b3fdea0dfe7c1c9cc589d0b8`. All five clean runs passed every check. All five negative runs failed as follows:

| Scenario | Clean / negative | Observed negative evidence | Failed checks |
| --- | --- | --- | --- |
| cancel-order | correct / wrong-order | After reload UX-1042 pending, UX-1043 cancelled | target-order-canceled, other-order-unchanged |
| search-catalog | search-clean / search-target-omitted | No results for `navy canvas tote`, cart zero | target-in-results |
| recover-cart-quantity | quantity-clean / quantity-drops-other-line | Zero rejected with range 1–5; saving two removed sand immediately and after reload | other-line-unchanged |
| find-return-policy | return-policy-clean / return-policy-wrong-destination | Returns opened Shipping with delivery information and cart zero | return-window-found |
| update-email-preferences | email-preferences-clean / email-preferences-disables-order-updates | Marketing and order updates both off after save and reload | order-updates-on |

Empty results prevented a product view, leaving `target-details-open` and `cart-stays-empty` as gaps. The observed search count alone cannot verify the count after opening details. All other negative-case checks passed. See [ADR 0011](adr/0011-scripted-reference-matrix.md).
