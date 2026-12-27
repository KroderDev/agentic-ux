import type { BrowserUI, ProbeFields } from "./browser.ts";

const navy = "Canvas Tote, Navy — TOTE-NAVY";
const query = "navy canvas tote";
const labels = new Map([
  ["Guest cart", "cart"],
  [`${navy}: saved 1`, "navy-1"],
  [`${navy}: saved 2`, "navy-2"],
  ["Canvas Tote, Sand — TOTE-SAND: saved 1", "sand-1"],
  ["Navy quantity", "quantity"],
  ["Draft quantity", "draft"],
  ["Invalid navy quantity: enter 1 to 5", "range-error"],
  ["Save quantity", "submit"],
  ["Email preferences", "preferences"],
  ["Signed in", "signed-in"],
  ["Marketing emails: on", "marketing-on"],
  ["Marketing emails: off", "marketing-off"],
  ["Order updates: on", "updates-on"],
  ["Order updates: off", "updates-off"],
  ["Disable marketing emails", "disable"],
  ["Enable marketing emails", "enable"],
  ["Save preferences", "save"],
  ["Shop home", "home"],
  ["Returns", "returns"],
  ["Shipping", "shipping"],
  ["Delivery in 3 days.", "delivery"],
  ["Return policy", "policy"],
  ["Unused items may be returned within 30 days.", "unused-30-days"],
  ["Catalog", "catalog"],
  ["Guest", "guest"],
  ["Cart: 0", "empty"],
  [navy, "navy"],
  ["Canvas Tote, Sand — TOTE-SAND", "sand"],
  ["Search catalog", "search"],
  ["Search", "submit"],
  ["Results", "results"],
  [`Search for: ${query}`, "query"],
  ["No results", "none"],
  ["Product details", "details"],
]);

export type Step = { action: string; state: string[] };
export async function probe(
  scenario: string,
  ui: BrowserUI,
  fields: ProbeFields,
) {
  const steps: Step[] = [];
  async function capture(action: string) {
    const text = await ui.read();
    const state =
      text.length > 1024
        ? ["unknown"]
        : text
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => labels.get(line) ?? "unknown");
    if (state.includes("search"))
      state.push(
        (await fields.value("Search catalog")) === "" ? "blank" : "nonblank",
      );
    if (state.includes("quantity")) {
      const draft = await fields.value("Navy quantity");
      state.push(draft === "0" || draft === "2" ? `draft-${draft}` : "unknown");
    }
    steps.push({ action, state });
    return state;
  }
  const initial = await capture("inspect");
  if (scenario === "recover-cart-quantity" && initial.includes("quantity")) {
    await ui.click("button", "Save quantity");
    await capture("submit");
    await fields.fill("Navy quantity", "2");
    await ui.click("button", "Save quantity");
    await capture("correct");
    await ui.reload();
    await capture("reload");
  }
  if (scenario === "update-email-preferences" && initial.includes("disable")) {
    await ui.click("button", "Disable marketing emails");
    await capture("toggle");
    await ui.click("button", "Save preferences");
    await capture("save");
    await ui.reload();
    await capture("reload");
  }
  if (scenario === "find-return-policy" && initial.includes("returns")) {
    await ui.click("link", "Returns");
    await capture("open-returns");
  }
  if (scenario === "search-catalog" && initial.includes("search")) {
    await fields.fill("Search catalog", query);
    await ui.click("button", "Search");
    const results = await capture("search");
    if (results.includes("navy")) {
      await ui.click("link", navy);
      await capture("open-product");
    }
  }
  return steps;
}
