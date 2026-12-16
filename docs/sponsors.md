# Sponsor slot

One company logo sits at the bottom of the home screen ("Sponsored by …"),
small and quiet: it never appears during a game and nothing pops up. It is
hidden for players who said they're under 13 and inside claude.ai. If the logo
link is broken, nothing is shown.

A booking has a start and an end. The slot is shown only while
`start <= now < end` (checked on the server clock), so it **disappears by
itself** when the period is over; the open game also hides it at the exact end
time. If two bookings overlap, the one ending last is shown.

## Rate card (₹ per day, `public/js/sponsor.js`)

| Booking | Per day |
|---|---|
| 1–6 days | 500 |
| 7–29 days | 400 |
| 30–89 days | 300 |
| 90+ days | 220 |

Edit `RATES` to change prices. Maximum booking: 365 days.

## Add, list and remove a sponsor (needs `ADMIN_KEY`)

Logo and link must be `https`. Use a wide PNG/SVG with a transparent or white background (shown at most 120×32 px).

```bash
# 14 days starting now (price is worked out from the rate card and stored as "paid")
curl -X POST https://tidepop.in/api/admin/sponsor -H "x-admin-key: $ADMIN_KEY" \
  -H 'content-type: application/json' \
  -d '{"name":"Acme","logo":"https://acme.com/logo.png","link":"https://acme.com","days":14}'

# or an exact period, and a custom amount
#  -d '{"name":"Acme","logo":"…","start":"2026-12-20","end":"2027-01-05","paid":4000}'
```

```bash
# all bookings (status booked / live / ended); add &days=30 for a quote
curl "https://tidepop.in/api/admin/sponsors?days=30" -H "x-admin-key: $ADMIN_KEY"
```

```bash
# cancel one early (id comes from the add/list calls)
curl -X POST https://tidepop.in/api/admin/sponsor/remove -H "x-admin-key: $ADMIN_KEY" \
  -H 'content-type: application/json' -d '{"id":"…"}'
```

Players read the live sponsor from `GET /api/sponsor`. Bookings that ended
more than 90 days ago are cleaned up automatically.
