import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fixture, type FixtureVariant } from "./fixtures.ts";

export type ShopVariant =
  | "correct"
  | "ambiguous"
  | "non-persistent"
  | "wrong-order"
  | "blocked";
type Session = { startUrl: string; token: string };
type Customer = {
  variant: ShopVariant | FixtureVariant;
  cancelled: Set<string>;
  page: ReturnType<typeof fixture>;
};
const orders = [
  { id: "UX-1042", description: "Canvas tote bag — natural" },
  { id: "UX-1043", description: "Canvas tote bag — sand" },
];

function html(res: ServerResponse, status: number, body: string) {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8">
    <title>Canvas Shop</title><body><main>${body}</main></body></html>`);
}

function cancelPath(index: number) {
  return `/orders/${index + 1}/cancel`;
}

function ordersPage(customer: Customer, submitted: boolean) {
  const ambiguous = customer.variant === "ambiguous";
  const rows = orders.map(({ id, description }, index) => {
    const label = ambiguous ? `in row ${index + 1}` : id;
    const isCancelled = customer.cancelled.has(id);
    return `<tr><th scope="row">${ambiguous ? "Unavailable" : id}</th>
      <td>${ambiguous ? "Canvas tote bag" : description}</td>
      <td>${isCancelled ? "Cancelled" : "Pending"}</td><td>${
        isCancelled
          ? ""
          : `<form method="post" action="${cancelPath(index)}">
            <button type="submit">Cancel order ${label}</button></form>`
      }</td></tr>`;
  });
  return `<h1>Your orders</h1><p>Signed in as Synthetic Customer</p>
    <table><thead><tr><th scope="col">Order number</th><th scope="col">Item</th>
    <th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
    <tbody>${rows.join("")}</tbody></table>
    ${submitted ? '<script>history.pushState(null, "", "/")</script>' : ""}`;
}

export async function startShop() {
  const customers = new Map<string, Customer>();
  const server = createServer(async (req, res) => {
    const customer = customers.get(req.headers.authorization ?? "");
    if (!customer || customer.variant === "blocked")
      return html(res, 401, "<h1>Sign in required</h1>");
    if (customer.page) {
      let body = "";
      try {
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 128) return html(res, 413, "Too large");
        }
      } catch {
        return res.destroy();
      }
      const page = customer.page(req.method, req.url, body);
      return page
        ? html(res, 200, page)
        : html(res, 404, "<h1>Page not found</h1>");
    }
    if (req.method === "GET" && req.url === "/")
      return html(res, 200, ordersPage(customer, false));
    const order = orders.find((_, index) => req.url === cancelPath(index));
    if (req.method !== "POST" || !order)
      return html(res, 404, "<h1>Page not found</h1>");
    const cancelled =
      customer.variant === "non-persistent"
        ? new Set(customer.cancelled)
        : customer.cancelled;
    cancelled.add(
      customer.variant === "wrong-order" && order.id === "UX-1042"
        ? "UX-1043"
        : order.id,
    );
    html(res, 200, ordersPage({ ...customer, cancelled }, true));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { address, port } = server.address() as AddressInfo;
  const origin = `http://${address}:${port}`;

  return {
    origin,
    async withSession<T>(
      variant: ShopVariant | FixtureVariant,
      coordinate: (session: Session) => Promise<T>,
    ): Promise<T> {
      if (!server.listening) throw new Error("Shop is closed");
      const token = randomUUID();
      const authorization = `Bearer ${token}`;
      customers.set(authorization, {
        variant,
        cancelled: new Set(),
        page: fixture(variant),
      });
      try {
        return await coordinate({ startUrl: `${origin}/`, token });
      } finally {
        customers.delete(authorization);
      }
    },
    async close() {
      customers.clear();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
