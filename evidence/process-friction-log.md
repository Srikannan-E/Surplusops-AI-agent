# Process-friction log: how a Dubai hotel handles surplus food today

**Compiled:** 14 Nov 2026
**Purpose:** show, with real forms and steps, why the current process is slow and fragmented.
**Important:** the *routes, steps and forms* below come from the cited sources. The **friction analysis** and the **count of channels** are **our own synthesis**, not published statistics. Label them that way on slides.

For each route, capture a screenshot into `screenshots/` (names in the last column) so the evidence is visible, not only described.

## 1. Route map

| # | Route | Who is involved | How the hotel starts it | Steps (as published) | Lead time | Source IDs | Screenshot to capture |
|---|---|---|---|---|---|---|---|
| R1 | **Donate surplus to the UAE Food Bank** | Hotel, Food Bank (managed by Dubai Municipality), partner charities | Contact by email or phone, or use a drop-off point. No public online donor form was found in the pages checked. | Contact centre (8009999) or email uaefoodbank@dm.gov.ae, then arrange collection or drop-off at Al Quoz, Al Muhaisinah, Jebel Ali, Ajman, UAQ or RAK | Not published | C01, C02 | `C01_foodbank-uae-gov-page_<date>.png`, `C02_foodbank-contact_<date>.png` |
| R2 | **Compost non-rescuable food with Reloop** | Hotel, ReLoop (Ecyclex) | "Request a ReLoop assessment" or email, or create a free organisation account | 1) Tell them your location, food waste types and volume. 2) Assessment of space and volume. 3) Bins supplied and account set up by ReLoop. 4) Collections by vehicle with status notifications. Food-waste collection is business-only. | Not published | D01, D02, D03 | `D01_reloop-restaurant-page_<date>.png`, `D02_reloop-organizations_<date>.png` |
| R3 | **Other composter (The Waste Lab)** | Hotel, The Waste Lab | Online form on its website | Form, then collection bins and segregation guidelines, then pilots with hotels | Not published | D11 | `D11_wastelab-form_<date>.png` |
| R4 | **Distribute meals directly (IACAD permit)** | Individual or charity, IACAD | Online application on the IACAD service page | Submit application, request review, execution, result. Requirements: restaurant licence, donor ID and locations. | About 15 days, free; fines up to Dh500,000 for unpermitted distribution (press) | C12, C15 | `C12_iacad-meal-distribution-service_<date>.png` |
| R5 | **Collect through Emirates Red Crescent (Grace Conservation)** | Hotel or venue, ERC | Older reports describe contracts with venues and pickup after events | Venue arranges pickup; ERC collects cooked leftovers; distribution to the needy | Not published | C23, C26, C27 | `C23_erc-grace-conservation_<date>.png` |
| R6 | **Wedding and event surplus (new, Oct 2026)** | Venues, UAE Food Bank, Community Development Authority | Agreement announced; intake process not yet seen | Collect, transport, distribute (details to read in the full article) | Not published | C05, C06 | `C05_wedding-surplus-article_<date>.png` |
| R7 | **Pledge and report to ne'ma** | Hotel sustainability team, ne'ma | Sign the ne'ma pledge; register on the ne'ma Data Hub | Pledge, register, report data | Not published | B09, B15 | `B15_nema-pledge_<date>.png` |
| R8 | **Prove it to DET (sustainability requirements)** | Hotel sustainability committee, DET assessors | Maintain documents in the hotel's own systems | Food waste plan and monthly records, donation partnership records, post-event reports, monthly carbon calculator entries, annual report; assessed by documentation review and audit | Monthly and annual cycles | G01 | `G01_det-requirements-section-15_<date>.png` |
| R9 | **Sell leftovers on a marketplace (optional)** | Venue, resale app (for example Peekabox) | Partner portal listing | List surplus as surprise boxes; customer pays and collects in a pickup window | Same day | F01, F02 | `F01_peekabox-how-it-works_<date>.png` |

## 2. Our synthesis (label as analysis on slides)

| Observation | Basis |
|---|---|
| A hotel with banquet surplus may have **up to nine distinct routes or obligations** to choose between or satisfy (R1 to R9), each with its own contact point, form or account. | Count of rows above. This is our count, not a published figure. |
| **Most routes are contact-based** (phone, email, "request an assessment"), not instant. | R1, R2, R3 |
| **The one permit with a published lead time (about 15 days)** is far longer than the hours in which cooked surplus stays safe. Note: the IACAD permit applies to people distributing meals, so check whether it applies to hotel-to-charity donations. | R4, C15 |
| **Composting and rescue are separate relationships**, even though a Food Bank and ne'ma programme already links them in campaigns. | R1, R2, D08, D13 |
| **Evidence for DET is the hotel's own job.** DET lists a food-waste requirement with no template, so the hotel builds its own records. | R8, G01 |
| **Who decides is unclear at midnight.** No source describes a single owner for the decision. | Our reasoning, to test in survey and mentor sessions |

## 3. Questions to answer with a mentor or a real contact

1. Does the IACAD permit apply to a hotel donating to a registered charity, or only to the party distributing meals?
2. Is there an online donor or partner form for the UAE Food Bank, or is intake only by phone, email and drop-off?
3. What is the intake route for the new wedding and event surplus agreement?
4. Which Dubai Municipality guidance currently governs donation of cooked food from establishments?
5. Who in a typical hotel makes the call to donate or discard at night, and who approves it?

## 4. Evidence status

| Item | Status |
|---|---|
| Route steps (R1 to R9) | From the cited pages and excerpts. Confirm each by opening the page. |
| Lead times | Only R4 has a published figure (press). Others are unpublished. |
| Screenshots | Not yet captured. Add them to `screenshots/`. |

## 5. v2.1 assumed-requirement log (29 Nov 2026)

The following requirements were added to the codebase as `assumed=True` pending regulatory confirmation.
Each surfaces an **ASSUMED** badge in the UI and is logged in every TRANSPORT_CONFIRMED event.

| Requirement | Source cited | Status |
|---|---|---|
| Cooked hot/chilled items require a temperature-controlled vehicle | C22 (DM FSD GU63 — not yet read in full) | **ASSUMED** — badge shown to user; policy_gate blocks transport confirmation without `temp_controlled=True` for hot/chilled items |
| Compost booking does not compete with the safe-window countdown | Operational reasoning — compost is a scheduled collection, not a live delivery | **ASSUMED** — implemented as booking semantics; policy_gate never blocks `request_compost_booking` on window grounds |
| Partial acceptance residual routes directly to compost (next slot) | Operational reasoning — no alternative recipient contacted for residual to avoid re-rocking the ladder | **ASSUMED** — deterministic; residual allocated to `recipient-compost` automatically |
| Food Bank and two charities are seed recipients; actual partner onboarding is manual | No live API; partners are simulated | **ASSUMED** — all recipients carry `assumed=True`; no real partner data transmitted |
