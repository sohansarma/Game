# Sponsor slots

Companies can show a small logo in **8 places**, each with its own price. A
booking has a start and end; the logo shows only while `start <= now < end`
(server clock), so it **disappears by itself** when the period is over (open
screens hide it at the exact end time). A place is sold to one company at a
time. Nothing shows for a place with no sponsor, and logos are hidden for
players under 13 and inside claude.ai.

## Master switch (OFF by default)

Logos are **not shown anywhere until you switch them on**. Bookings can be
added while it is off; they simply stay hidden. Logos appear on their own,
with no label, just the logo.

```bash
curl -X POST https://tidepop.in/api/admin/sponsor/toggle -H "x-admin-key: $ADMIN_KEY" \
  -H 'content-type: application/json' -d '{"on":true}'    # {"on":false} switches off again
```

`GET /api/admin/sponsors` shows the current state in `on`.

## Places and prices (₹ per day for a 1-day booking; `public/js/sponsor.js`)

| Slot id | Where | Per day |
|---|---|---|
| `hub_top` | Home, under the title | 900 |
| `hub_mid` | Home, between games and missions | 700 |
| `hub_bottom` | Home, footer | 300 |
| `level_complete` | "Level complete" and "Dive complete" pop-ups | 800 |
| `daily_treasure` | Daily reward pop-up | 600 |
| `leaderboard` | Bottom of the leaderboards | 400 |
| `league` | Bottom of the weekly league | 350 |
| `cove` | Bottom of Your Cozy Cove | 250 |

Longer bookings pay a share of that: 7+ days 80%, 30+ days 60%, 90+ days 45%
(max 365 days). Edit `SLOTS` / `DISCOUNTS` to change prices; the game, the
server and the form all read the same file.

## The advertiser form

`/sponsor.html` ("Advertise" link on the home screen footer; `?slot=hub_top`
pre-selects a place). The company picks places and days, sees a live price and
sends name, email, phone, website and a message. It is saved on the server
(max 500 kept, a hidden field catches simple bots, rate-limited per IP).
**No email is sent automatically**: read new enquiries with

```bash
curl "https://tidepop.in/api/admin/inquiries" -H "x-admin-key: $ADMIN_KEY"
```

## Booking a company after they pay (needs `ADMIN_KEY`)

Logo and link must be `https` (wide PNG/SVG, shown at most 120×32 px).

```bash
curl -X POST https://tidepop.in/api/admin/sponsor -H "x-admin-key: $ADMIN_KEY" \
  -H 'content-type: application/json' \
  -d '{"slot":"hub_top","name":"Acme","logo":"https://acme.com/logo.png","link":"https://acme.com","days":14}'
# or an exact period / custom amount:
#  -d '{"slot":"cove","name":"…","logo":"…","start":"2026-12-20","end":"2027-01-05","paid":4000}'
```

If the place is already booked for those dates you get a 409 saying until when.

```bash
curl "https://tidepop.in/api/admin/sponsors" -H "x-admin-key: $ADMIN_KEY"   # all bookings: booked / live / ended
curl -X POST https://tidepop.in/api/admin/sponsor/remove -H "x-admin-key: $ADMIN_KEY" \
  -H 'content-type: application/json' -d '{"id":"…"}'                          # cancel early
```

Public reads: `GET /api/sponsors` (live logos by slot, empty while the switch is off), `GET /api/sponsor/slots`
(when each place is free again). Bookings ended over 90 days ago are cleaned up.
