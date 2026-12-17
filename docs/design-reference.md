# Design reference: what the new UI is modelled on

Reference: "Ai Analytics Dashboard" by Yana Ivchak on Dribbble, shared by the user on 17 Dec.
The image itself is not in this repository (it is someone else's work); the values below were
sampled from it at 3200x2400 when the UI was rebuilt, not written from memory.

## Palette (sampled)

| Role | Value | Where it comes from |
| --- | --- | --- |
| App canvas | `#162232` | dominant colour, 36% of pixels: sidebar and main surface are the same navy |
| Card surface | `#1B2434` | metric cards, panel bodies |
| Raised surface | `#202B3E` | search field, table heads, hover rows |
| Inset well | `#131B29` | the icon rail, chart wells |
| Hairline border | `#263049` | every card edge, dividers |
| Strong border | `#33405C` | inputs and focusable controls |
| Text primary | `#F2F5FA` | titles, metric values |
| Text secondary | `#A7B0C4` | card labels, nav items |
| Text muted | `#6E7992` | captions, axis labels, placeholders |
| Indigo (action, active) | `#4A52D0` | active nav bar, primary button, badges |
| Active tile | `#3A3F8F` | icon tile inside each card, rail active square |
| Periwinkle | `#7C8BFF` | second chart series, links |
| Violet | `#B373FB` | first chart series, donut outer ring |
| Blue | `#4C8DFF` | third chart series, donut inner ring |
| Mint (positive only) | `#82E4A9` | delta badges, the "saved" callout |
| Text on mint | `#0E3B27` | the only dark-on-light text in the app |
| Track / grid | `#333E58` | donut track, chart gridlines |

Colour rule: chrome stays navy and indigo; the violet-periwinkle-blue ramp is reserved for data; mint
appears only on a positive delta or a savings callout. Nothing else is saturated.

## Type

Inter. Page title 30/1.15 600, card title 15/1.4 500, metric value 30/1.1 600 tabular,
body 13.5/1.5 400, label 11.5/1.4 500, section label 10.5 uppercase tracking .08em.
Numbers are always tabular and set two steps larger than the label above them.

## Geometry

Card radius 16, icon tile 12, button 10, input 10, badge 8, pill 999.
Page padding 24, card padding 18, grid gap 16, nav row height 40 with 10/12 padding.
Shadows are almost absent: `0 1px 0 rgba(255,255,255,.03) inset, 0 8px 24px rgba(5,9,17,.35)`.
Depth comes from a 1px hairline plus a small luminance step, not from drop shadows.

## What makes it feel good rather than merely clean

1. One hue family for chrome, a second for data, one accent for good news. The eye always knows
   which layer it is looking at.
2. Every card opens with a rounded icon tile, so cards are scannable before any text is read.
3. Numbers are big, tabular and left aligned; labels are small and above them. No centred stat blocks.
4. Badges are the only saturated fill inside a card, so state lands first.
5. Radii are generous and consistent (16 on cards, 12 on tiles, 10 on controls), which softens a dark UI.
6. The sidebar carries the brand lockup, small-caps section labels, an indigo active bar, and a promo
   card at the foot; the chrome has weight without competing with the content.

## Choices made applying it to Attest

- **No second icon rail.** The reference's narrow rail is a product switcher. Attest has one product and
  ten nav items, so a rail would duplicate the sidebar. The sidebar takes the rail's treatment instead:
  inset well background, 20px radius, indigo active bar.
- **Mint means cited, not "up".** In Attest the trust signal is the citation. Mint is used for verified
  evidence and for positive deltas; amber for thin evidence, rose for a missing claim or a failed guard.
- **The citation guard stays visible.** The reference has an "Upgrade Pro" promo at the sidebar foot;
  that slot carries the live guard counter instead, because in this product it is the trust statement.
- **Density kept.** The reference is a marketing dashboard with three cards per row; Attest screens are
  dense working surfaces, so paddings are 18/16 rather than 24/20 and the type scale is one step tighter
  inside tables.

## What was rebuilt

Applied across all sixteen screens (screenshots in `docs/screenshots/ui`):

- **Tokens.** `tailwind.config.js` carries the sampled palette as `ink` (surfaces), `mist` (type),
  `iris` (accent), `jade`/`mint`, `amber`, `rose` and a four-step `series` ramp; type steps `title`
  (28/34), `metric` (30/34), `2xs` (11/15), `3xs` (10.5/14); radii `card` 16 / `tile` 12 / `control` 10;
  shadows `panel` (hairline inset + soft drop) and `pop`. Raw hex is confined to the chart ramp: the two
  bar gradients (`#4A52D0 → #7C8BFF` for the funnel, `#5BD394 → #82E4A9` for skill bars), the radar grid
  and the graph node fills.
- **Chrome.** Sidebar is a floating inset card (12px margin, 20px radius, 8px indigo logo tile, 13px nav
  rows, indigo active bar, citation-guard card at the foot above the primary Create requisition button).
  Page headers are one component: uppercase 10.5px breadcrumb, 28px title, meta pills inline, actions
  right, optional tab strip.
- **Cards.** `.panel` is the single card surface; `.tile` the icon tile; `.metric-value` the 30px
  tabular number; `.badge-good` the one saturated badge in a card. Metric tiles are one shared
  component, so the dashboard, analytics and interviews read as the same object.
- **State colour.** Every badge is a tint (15% fill, 35% border, colour text) rather than a solid fill,
  so mint/amber/rose read as state and not as decoration. Node cards on the workflow canvas carry state
  in their header strip (mint ready, amber running, rose failed) and type in a coloured dot, instead of
  six saturated header bars.
- **Charts.** Donut in violet on a `#333E58` track; funnel bars and skill bars as gradients; radar at
  8% fill with 2px strokes and halo'd axis labels; graph edges at 10-40% opacity with halo'd labels and
  a legend. Series colours are the four-step ramp in a fixed order.
- **Fixes made while restyling, not just paint.** Analytics header no longer truncates (scope chips moved
  to their own strip); the "Where they differ most" compare list now sorts by spread, which is what the
  heading promises; the copilot shows a call signature (`job_id=…, limit=5`) instead of raw JSON; the
  audit trail shows a one-line summary of each payload with the full object on hover; the talent graph
  gained a legend and legible labels; requisitions, search and audit moved from a centred 900px column
  onto the same full-width header as every other screen.

### Conflicts with the reference, and what was chosen

- **Second icon rail:** omitted. It is a product switcher and Attest has one product; the sidebar takes
  the rail's inset treatment instead.
- **Promo card:** replaced by the live citation-guard counter. The reference sells an upgrade; Attest's
  most valuable always-visible number is "0 mismatched".
- **Sidebar width:** 236px against the reference's ~260px. Attest has ten items and dense tables; the
  extra 60px goes to the work surface.
- **Metric cards:** three per row in the reference, four or five in Attest, because the dashboard reports
  five numbers that a recruiter compares at a glance.
- **Light-on-dark gradients:** used only in the funnel and skill bars. The reference gradients its hero
  chart; Attest keeps gradients out of surfaces so cards stay flat and legible under dense text.
