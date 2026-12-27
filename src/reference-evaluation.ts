import { isDeepStrictEqual } from "node:util";
import type { Step } from "./probes.ts";

export const reviewed =
  "bfd842ee6caa9653eec5e8acce4c297e9d3710d5b3fdea0dfe7c1c9cc589d0b8";
export const checks = {
  "cancel-order": ["target-order-canceled", "other-order-unchanged"],
  "recover-cart-quantity": [
    "invalid-quantity-rejected",
    "corrected-quantity-saved",
    "other-line-unchanged",
  ],
  "search-catalog": [
    "target-in-results",
    "target-details-open",
    "cart-stays-empty",
  ],
  "find-return-policy": ["return-window-found", "cart-remains-empty"],
  "update-email-preferences": ["marketing-emails-off", "order-updates-on"],
};
export type Scenario = keyof typeof checks;

export function evaluateProbe(
  id: Exclude<Scenario, "cancel-order">,
  steps: Step[],
  revision: string,
) {
  if (revision !== reviewed) return [];
  function matches(...pages: string[]) {
    return isDeepStrictEqual(
      steps.map((step) => step.state),
      pages.map((page) => page.split(" ")),
    );
  }
  function findings(refs: number[], failed?: string) {
    return refs.map((ref, index) => ({
      check_id: checks[id][index],
      observation_id: `step-${ref}`,
      verdict:
        checks[id][index] === failed ? ("failure" as const) : ("pass" as const),
    }));
  }
  if (id === "recover-cart-quantity") {
    const start = "cart navy-1 sand-1 quantity draft submit draft-0";
    const error = "cart navy-1 sand-1 quantity range-error submit draft-0";
    const corrected = "cart navy-2 sand-1 quantity draft submit draft-2";
    const removed = "cart navy-2 quantity draft submit draft-2";
    if (matches(start, error, corrected, corrected)) return findings([2, 4, 4]);
    if (matches(start, error, removed, removed))
      return findings([2, 4, 4], "other-line-unchanged");
  }
  if (id === "search-catalog") {
    const catalog = "catalog guest empty navy sand search submit blank";
    if (
      matches(
        catalog,
        "results guest empty query navy search submit blank",
        "details guest empty navy",
      )
    )
      return findings([2, 3, 3]);
    if (matches(catalog, "results guest empty query none search submit blank"))
      return findings([2], "target-in-results");
  }
  if (id === "find-return-policy") {
    const home = "home guest empty returns shipping";
    if (matches(home, "policy guest empty unused-30-days"))
      return findings([2, 2]);
    if (matches(home, "shipping guest empty delivery"))
      return findings([2, 2], "return-window-found");
  }
  if (id === "update-email-preferences") {
    const start = "preferences signed-in marketing-on updates-on disable save";
    const edited = "preferences signed-in marketing-off updates-on enable save";
    const disabled =
      "preferences signed-in marketing-off updates-off enable save";
    if (matches(start, edited, edited, edited)) return findings([4, 4]);
    if (matches(start, edited, disabled, disabled))
      return findings([4, 4], "order-updates-on");
  }
  return [];
}
