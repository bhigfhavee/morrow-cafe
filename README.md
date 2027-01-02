# Morrow Café — website & notification integration

Independent café portfolio project demonstrating a responsive menu, order-request tickets, booking requests, and serverless WhatsApp notification endpoints.

**[Hosted demo](https://morrow-cafe-azure.vercel.app/)** · [Automated tests](tests/notifications.test.mjs)

## Architecture

- Responsive HTML and browser JavaScript render menus, generate local-only sample order and booking tickets without transmitting form data.
- `POST /api/orders` and `POST /api/bookings` validate inputs and call the WhatsApp Cloud API via a shared server-side module.
- The server sends seven booking or eight order template parameters in the configured order. Credentials and recipient configuration stay server-side.
- A request is not a confirmed booking, order or payment.

## Run and test

Use Node.js 22 or newer. No package install is required for the mocked endpoint tests.

```sh
git clone https://github.com/bhigfhavee/morrow-cafe.git
cd morrow-cafe
node --test tests/*.test.mjs
python -m http.server 8000
```

Open http://localhost:8000 for frontend-only preview. To exercise serverless routes locally, use Vercel development tooling; the Python server cannot serve them.

The test suite mocks the provider and Redis REST transport (no real messages). CI additionally exercises the Lua budget logic on disposable Redis. It covers template parameter order, HTTP method handling, validation, missing configuration and provider failures.

## Configuration

Copy the variable names from [`.env.example`](.env.example) to the deployment environment. Use a Meta WhatsApp Business account with an approved matching template. Never commit real credentials.

Booking template fields: reference, name, phone, guests, date, time, notes.

Order template fields: reference, name, phone, collection date, collection time, items, estimated total, notes.

The public demo never calls the notification routes. These optional endpoints are integration examples; configure only for an authorized real-business deployment.

## Notification abuse protection

Both endpoints share atomic Redis fixed-window budgets: 6 accepted requests per network per 10 minutes, 60 across the service per hour, and 150 per day. The budgets count attempts, not confirmed sends; no refunds or automatic retries are performed after uncertain delivery. IP keys use HMAC and IPv6 /64 grouping; raw submission fields never enter Redis. Missing or unavailable Redis configuration stops outbound calls. HTTP 429/503 responses include Retry-After. Set an independent Redis instance or scope per environment and a server-only random secret of at least 32 characters. These conservative limits constrain abuse but cannot eliminate distributed attacks or denial of service. Review them against approved business capacity before enabling delivery. Do not configure a live provider in an untrusted preview.

## Scope and release gates

This is an independent portfolio concept, not an official commercial website. The browser generates preview tickets only. Optional server routes remain separate from the demo. It does not persist orders, verify pricing or inventory, or process payments. Before enabling live orders, add server-side availability and pricing checks, stronger anti-bot controls, consent/privacy controls, and hosted integration testing. Provider configuration and actual outbound delivery have not been verified by the mocked tests.

## Manual QA

Verify responsive navigation, menu, print ticket, booking form, keyboard navigation, reduced motion and third-party asset loading. Check provider delivery only with an approved testing recipient and configured credentials.
