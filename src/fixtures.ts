export type FixtureVariant =
  | "quantity-clean"
  | "quantity-drops-other-line"
  | "search-clean"
  | "search-target-omitted"
  | "return-policy-clean"
  | "return-policy-wrong-destination"
  | "email-preferences-clean"
  | "email-preferences-disables-order-updates";
type Page = (
  method: string | undefined,
  path: string | undefined,
  body: string,
) => string | undefined;

const saved = '<script>history.pushState(null, "", "/")</script>';

function cart(drop: boolean): Page {
  let navy = 1,
    draft = 0,
    sand = true;
  return (method, path, body) => {
    if (path !== "/") return;
    let error = false;
    if (method === "POST" && /^quantity=\d$/.test(body)) {
      draft = Number(body.at(-1));
      error = draft < 1 || draft > 5;
      if (!error) {
        navy = draft;
        if (drop && draft === 2) sand = false;
      }
    } else if (method !== "GET") return;
    return `<h1>Guest cart</h1><p>Canvas Tote, Navy — TOTE-NAVY: saved ${navy}</p>
 ${sand ? "<p>Canvas Tote, Sand — TOTE-SAND: saved 1</p>" : ""}
 <form method="post"><label>Navy quantity <input name="quantity" maxlength="1" value="${draft}"></label>
 <p>${error ? "Invalid navy quantity: enter 1 to 5" : "Draft quantity"}</p>
 <button>Save quantity</button></form>${method === "POST" ? saved : ""}`;
  };
}

const guest = "<p>Guest</p><p>Cart: 0</p>";
const products = ["Navy", "Sand"].map((color) => ({
  path: `/products/${color}`,
  label: `Canvas Tote, ${color} — TOTE-${color.toUpperCase()}`,
}));

function catalog(omit: boolean): Page {
  return (method, path, body) => {
    const product = products.find((p) => p.path === path);
    if (method === "GET" && product)
      return `<h1>Product details</h1>${guest}<p>${product.label}</p>`;
    if (path !== "/") return;
    const form =
      '<form method="post"><label>Search catalog <input name="q" maxlength="40"></label><p><button>Search</button></p></form>';
    if (method === "GET")
      return `<h1>Catalog</h1>${guest}${products.map((p) => `<p>${p.label}</p>`).join("")}${form}`;
    const query = new URLSearchParams(body).get("q");
    if (method !== "POST" || !query || !/^[a-z ]{1,40}$/i.test(query)) return;
    const matches = products.filter(
      (p) =>
        !(omit && p.label.includes("Navy")) &&
        query
          .toLowerCase()
          .split(" ")
          .every((word) => p.label.toLowerCase().includes(word)),
    );
    const results = matches
      .map((p) => `<p><a href="${p.path}">${p.label}</a></p>`)
      .join("");
    return `<h1>Results</h1>${guest}<p>Search for: ${query}</p>${results || "<p>No results</p>"}${form}`;
  };
}

function preferences(disable: boolean): Page {
  let marketing = true,
    updates = true,
    draft = true;
  return (method, path, body) => {
    if (path !== "/") return;
    if (method === "GET") draft = marketing;
    else if (method === "POST" && body === "edit=toggle") draft = !draft;
    else if (method === "POST" && body === "edit=save") {
      marketing = draft;
      if (disable && !marketing) updates = false;
    } else return;
    return `<h1>Email preferences</h1><p>Signed in</p><p>Marketing emails: ${draft ? "on" : "off"}</p><p>Order updates: ${updates ? "on" : "off"}</p>
 <form method="post"><p><button name="edit" value="toggle">${draft ? "Disable" : "Enable"} marketing emails</button></p><button name="edit" value="save">Save preferences</button></form>${method === "POST" ? saved : ""}`;
  };
}

export function fixture(variant: string): Page | undefined {
  if (
    variant === "email-preferences-clean" ||
    variant === "email-preferences-disables-order-updates"
  )
    return preferences(variant === "email-preferences-disables-order-updates");
  if (
    variant === "return-policy-clean" ||
    variant === "return-policy-wrong-destination"
  )
    return (method, path) => {
      if (method !== "GET") return;
      if (path === "/")
        return `<h1>Shop home</h1>${guest}<p><a href="${variant === "return-policy-clean" ? "/returns" : "/shipping"}">Returns</a></p><p><a href="/shipping">Shipping</a></p>`;
      if (path === "/returns")
        return `<h1>Return policy</h1>${guest}<p>Unused items may be returned within 30 days.</p>`;
      if (path === "/shipping")
        return `<h1>Shipping</h1>${guest}<p>Delivery in 3 days.</p>`;
    };
  if (variant === "search-clean" || variant === "search-target-omitted")
    return catalog(variant === "search-target-omitted");
  if (variant === "quantity-clean" || variant === "quantity-drops-other-line")
    return cart(variant === "quantity-drops-other-line");
}
