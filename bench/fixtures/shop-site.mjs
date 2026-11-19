// A small local shop for the browser benchmark: a home page with 30 products,
// a search form and a contact form, a results page and product pages.
import http from "node:http";

const page = (body, title = "Acme Shop") =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

const products = Array.from({ length: 40 }, (_, i) => ({ id: i, name: `Widget ${i}`, price: 10 + i }));
const kinds = ["steel", "oak", "carbon", "brass", "ceramic"];
const menu = ["Widgets", "Gadgets", "Tools", "Garden", "Kitchen", "Office"].map(
  (group) =>
    `<li>${group}<ul>${["New", "Best sellers", "Deals", "Accessories", "Spares"].map((x) => `<li><a href="/c/${group}/${x}">${group}: ${x}</a></li>`).join("")}</ul></li>`,
);
const footerLinks = ["About us", "Careers", "Press", "Stores", "Delivery", "Returns", "Warranty", "Gift cards", "Trade accounts", "Affiliates", "Help centre", "Contact", "Privacy", "Terms", "Cookies", "Accessibility", "Sitemap"];

const home = page(`<header><nav><a href="/">Home</a> <a href="/products">Products</a> <a href="/about">About</a> <a href="/login">Sign in</a><ul class=menu>${menu.join("")}</ul></nav>
<p>Spring sale: 20% off garden tools until Sunday. Members get free returns.</p></header>
<main><h1>Acme Shop</h1><p>Welcome to the best shop for widgets. Free delivery on orders over $50. Returns within 30 days.</p>
<h2>Featured</h2><ul>${products
  .map(
    (p) =>
      `<li><a href="/p/${p.id}">${p.name}</a> <span>$${p.price}.00</span> <p>Hand-finished ${kinds[p.id % 5]} widget, ${4 + (p.id % 6)} cm, rated ${(3.5 + (p.id % 15) / 10).toFixed(1)} by ${20 + p.id * 7} buyers.</p><button onclick="this.textContent='Added'">Add to cart</button></li>`,
  )
  .join("")}</ul>
<form action="/search" method="get"><label for=q>Search</label><input id=q name=q placeholder="Search widgets"><button>Go</button></form>
<h2>Contact us</h2>
<form id=contact onsubmit="event.preventDefault(); document.getElementById('ok').hidden=false">
<input name=name placeholder="Your name"><input type=email name=email aria-label="Email">
<select name=topic aria-label="Topic"><option>Sales</option><option value=support>Support</option><option>Press</option></select>
<label><input type=checkbox name=news> Newsletter</label><textarea name=msg placeholder="Message"></textarea><button type=submit>Send</button></form>
<p id=ok hidden>Thanks, we got your message. Ticket T-4471.</p>
</main><footer>${footerLinks.map((x) => `<a href="/info/${encodeURIComponent(x)}">${x}</a>`).join(" · ")}<p>© Acme Shop Ltd. Prices include VAT.</p></footer>`);

export function startShop(port = 0) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (u.pathname === "/search") {
      const q = (u.searchParams.get("q") ?? "").toLowerCase();
      const hits = products.filter((p) => q.split(/\s+/).some((w) => w && p.name.toLowerCase().includes(w))).slice(0, 5);
      return res.end(
        page(
          `<h1>Results for ${q}</h1><ol>${(hits.length ? hits : products.slice(1, 3)).map((p) => `<li><a href="/p/${p.id}">${p.name}</a> $${p.price}.00</li>`).join("")}</ol>`,
          "Search · Acme Shop",
        ),
      );
    }
    const m = /^\/p\/(\d+)$/.exec(u.pathname);
    if (m) {
      const p = products[Number(m[1])] ?? products[0];
      return res.end(page(`<h1>${p.name}</h1><p>A very fine widget. In stock: 14.</p><p>Price: $${p.price}.00</p><button>Buy now</button>`, `${p.name} · Acme Shop`));
    }
    res.end(home);
  });
  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () => {
      const { port: p } = server.address();
      resolve({ url: `http://localhost:${p}`, close: () => new Promise((r) => server.close(() => r())) });
    }),
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startShop(Number(process.argv[2] || 8765)).then((s) => console.log(s.url));
}
