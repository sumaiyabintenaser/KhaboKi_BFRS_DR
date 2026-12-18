# Foodi and foodpanda public-flow reconnaissance

## 15 October 2026 review integration

Selenium inspection of `https://www.foodpanda.com.bd/restaurant/j4j5/rokomari-food-zone/reviews` established a separate host that earlier captures excluded: `reviews-api-bd.fd-api.com`. The page requests `GET /reviews/vendor/j4j5?global_entity_id=FP_BD&limit=50&has_dish=true`, with `nextPageKey` for subsequent pages. Direct server replay succeeded and returned 50 review records. The response has `data`, `pageKey`, and `heroImage`; review records include text, createdAt, ratings (topics `overall`, `restaurant_food`, `rider`), reviewer metadata, and optional product references/replies.

The new adapter keeps only the first up to 10 nonblank comments, the `overall` star score, and creation date; UUIDs are used only transiently to avoid duplicates. It does not return reviewer names, IDs, avatars, order references, replies, or product metadata, and does not save live review bodies to disk. A missing overall score remains unknown rather than substituting rider stars. At most two pages are read per selection. The shared XLM-R/word-occlusion path serves both Foodi and foodpanda, and the existing frontend summary/filter controls now accept foodpanda results. Provider errors are surfaced, not replaced with captured reviews. Review requests remain click-triggered.

The diagnostic `probe_foodpanda_reviews.py` prints response field types rather than review bodies. Tests cover sample limits, blank/duplicate handling, cursor pagination, overall-star selection, ID validation, malformed responses, transport errors, empty samples, and shared inference/explanations. Earlier review-unavailability notes below are historical.

## 14 October 2026 backend recheck

- An ordinary Selenium page load succeeded and captured `GetVendorListPage` with `totalVendors: 1209`. The existing adapter extracted 57 unique restaurants from that first response, not all 1,209. Evidence: `research_artifacts/foodpanda/public-api-responses_20261014T123134Z.json`.
- The current observed client version is `VENDOR-LIST-MICROFRONTEND.26.42.0002`; the persisted query hash and input structure are unchanged. The backend client headers were updated to this observed version.
- Cuisine groups use `VENDOR_INFO_CUISINES` (plural). The adapter now recognizes this field; the captured Pazzi Fox Pizza record correctly yields `Pizza`.
- Replaying the fresh captured request with its public headers directly from Python still returns zero vendors and `VendorListingPageFrontendComponent` placeholders. The same result occurs at the default Dhaka pin, the captured page pin, and a Dhanmondi pin. A minimal-header control returns a GraphQL error requiring `Customer-Latitude`. These tests do not establish which additional session/context requirement is missing.
- Placeholder-only responses now produce provider status `error` with code `listing_context_unresolved`, rather than claiming verified zero coverage. Actual empty component lists remain `empty`; malformed listing schemas raise an explicit error.
- A subsequent Selenium visit encountered a human-verification/access-denied page. Automated interaction stopped. The diagnostic helper supports waiting for the user to complete verification; no automated solving or bypass is implemented.
- Run `python Codes/webapp/research_tools/test_foodpanda.py` for six offline regression tests covering the fresh capture, request coordinates, field normalization, duplicate/optional fields, placeholder versus empty responses, malformed/GraphQL responses, and transport failures. Saved captures are test fixtures only, never runtime listing results.
- `research_tools/probe_foodpanda.py --manual-verification` compares website-session and backend replays if the page is accessible. It prints header names but does not persist session credentials.

### Resolution from the full Selenium network events

The earlier capture allowlist omitted `perseus-client-id` and `perseus-session-id`. After the website became accessible, a comparison using ordinary Selenium network events showed that captured non-secret headers returned 1,209 vendors even without `x-fp-api-key`. Removing the client/session identifiers returned zero. Controlled backend tests with newly generated UUIDs then isolated the required combination: client ID alone returned zero, session ID alone returned zero, `dps-session-id` alone returned zero, and client ID plus session ID returned 1,209 vendors / 57 unique first-page restaurants. Browser replay also returned HTTP 200 and 1,209 vendors.

The backend now generates its own anonymous UUID client/session identifiers once per process and sends both headers. It does not copy browser session values, cookies, or API keys. Live concurrent tests succeeded at the default Dhaka pin (57 returned / 1,168 reported total), captured page pin (57 / 1,209), and Dhanmondi (56 / 1,181). Totals and ordering can change. The adapter returns the first page only; it does not claim to fetch every vendor reported in `totalVendors`. Foodpanda review-text analysis remains unavailable.

The listing integration is restored with this header fix. No frontend files were changed. `research_tools/check_foodpanda_ui.py` checks the existing local UI using Selenium, including provider filtering, opening details, and absence of review inference requests during listing/sorting.

Last inspected with Selenium on 6 October 2026. This document captures the customer-visible discovery flow and API metadata needed to shape the demo. The Foodi and Foodpanda artifacts include public request and response examples, with contact/credential fields redacted and cookies/auth headers omitted.

## Summary for app development

- Both platforms make restaurant availability depend on a selected delivery area/address. A map pin is useful for the app, but the provider still needs its own address/zone resolution before the app can claim a restaurant delivers there.
- Store each provider result as a separate outlet record first. Keep the provider name, provider outlet ID, source URL, returned availability, rating/count, ETA, fee, price level, cuisine, and offer fields separate. Merge outlets only when there is strong identity evidence.
- The public flows prove that restaurant discovery and menu pages exist. They do not establish a supported city-wide discovery API or a review-export API.
- The observed API routes are undocumented website traffic, not approved integration contracts. The app now sends live requests to the observed listing operations using the selected map point; current direct-call authorization and provider-context limits are recorded below.
- Foodpanda showed a human-verification checkpoint when a restaurant detail page was opened during this pass. Inspection stopped at the checkpoint; no challenge was solved or bypass attempted.

## Captured artifacts

- [Foodi public API request/response capture](research_artifacts/foodi/public-api-responses.json) contains successful listing/filter, location, and outlet-detail responses. It includes request examples from a public-area demo run; email, phone, mobile, contact, cookie, and authentication values are redacted or omitted.
- [Earlier supplementary Foodi responses](research_artifacts/foodi/public-api-capture.json) retains additional JSON responses and route/status metadata from the first Selenium pass.
- [Foodpanda public API request/response capture](research_artifacts/foodpanda/public-api-responses.json) contains the successful homepage listing vendor response, GraphQL listing/search responses, address form and configuration responses. This retry captured 14 network entries and 8 JSON bodies on an ordinary homepage load. The public-area suggestion was unavailable, so no address selection was made.
- [Provider listing snapshot](research_artifacts/provider-listing-snapshot.json) extracts only restaurant-listing fields from the successful Selenium captures: 12 Foodi branches at the captured Dhanmondi point and 43 foodpanda restaurants at the captured homepage point.
- [Earlier Foodpanda verification-checkpoint capture](research_artifacts/foodpanda/public-api-checkpoint.json) records a separate 403 verification response. Page HTML and challenge text are omitted.
- [Selenium capture helper](research_tools/capture_public_responses.py) saves public API request/response examples from normal page loads. It redacts contact and credential fields, omits cookies/auth-session paths, caps response bodies at 5 MB, and writes checkpoint attempts separately.

These are small demo-research snapshots, not stable API specifications or feeds.

## foodpanda

### Customer flow and visible data

1. The homepage starts in a generic location state and displays restaurant listings.
2. **New address / Select your address** opens an address panel with **Enter your address**, **Locate me**, and popular city shortcuts. Public neighborhood searches can return address suggestions.
3. Delivery and pick-up are separate modes. The header also exposes grocery and shop destinations.
4. The listing view exposes sorting by relevance, fastest delivery, distance, and top rated. Filters include rating threshold, offers, vouchers, cuisine, and price.
5. Search is labelled for restaurants, cuisines, and dishes.
6. Listing cards can show a restaurant name, rating, a review-count bucket, delivery-time estimate, price level, cuisine, delivery fee, and offer/new badges. Some cards may lack a rating/count.
7. The successful vendor response contains listing metadata and outlet fields including ID/code, name, address, coordinates, cuisines, distance, delivery duration range, minimum order, rating, review counts, active/delivery/pickup flags, tags, discounts, and URL. The capture used `limit=1`; treat this as a schema example rather than a full listing dump.
8. Opening a restaurant detail page hit a human-verification checkpoint in a separate earlier pass. Menu/review detail behavior was therefore not inspected.

### Public-page requests observed

| Method | Host | Path | Seen in flow |
|---|---|---|---|
| GET | `bd.fd-api.com` | `/api/v5/address-service/form/default` | Address panel initialization |
| GET | `bd.fd-api.com` | `/vendors-gateway/api/v1/pandora/vendors` | Restaurant listings; query keys include country, language, latitude/longitude, limit/offset, vertical, configuration, include, customer type, and label options |
| POST | `bd.fd-api.com` | `/graphql` | Listing/search page data; request JSON contains `operationName`, `variables`, and `extensions`; operation names included `GetVendorListPage` and `PreSearchPage` |
| GET | `bd.fd-api.com` | `/api/v5/address-service/form/default` | Address form and default map/address configuration |
| GET | `bd.fd-api.com` | `/api/v5/configuration/customer` | Public customer configuration fetched by the homepage |
| GET | `bd.fd-api.com` | `/api/v5/configuration/password-rules` | Password-rule configuration fetched by the homepage |

During the 6 October ordinary homepage load, the vendor route and both GraphQL operations returned HTTP 200. The vendor response wrapper uses `status_code`, `message`, and `data`; its `data` includes `available_count`, `returned_count`, `items`, aggregations, and pagination/delivery counts. A vendor item includes location, cuisine, distance, delivery, rating/review count, pricing, availability, and link fields. GraphQL responses use `data` and `extensions`; `GetVendorListPage` returned a `vendorListingPage` with components, token pagination, aggregations, and total vendor count, while `PreSearchPage` returned search components. The captured GraphQL request body retains operation names and variables (with sensitive values redacted by the helper). Full sanitized bodies are in the Foodpanda JSON artifact. The prior checkpoint remains separately documented; no challenge was solved or bypassed.

An additional fresh-profile Selenium page load on 6 October at 15:10 UTC captured `GetVendorListPage` returning HTTP 200 and `totalVendors: 1160` for coordinates `23.803782, 90.414964`; its first response contained 57 `VendorData` nodes across the page components. The normal area suggestion flow was unavailable, so this response does not establish that a manually selected app pin has the same delivery coverage. The app's backend sent the same operation and coordinates directly but received HTTP 200 with `totalVendors: 0`; bootstrapping with an ordinary homepage GET and adding browser-like non-secret headers did not change that result. A subsequent fresh-profile Selenium page load at 15:12 UTC landed on an access-denied page; capture stopped without interaction. The successful and checkpoint captures are saved as `research_artifacts/foodpanda/public-api-live_20261006T151008Z.json` and `research_artifacts/foodpanda/public-api-live_20261006T151202Z.json`. The capture helper now records additional non-secret GraphQL client, locale, platform, and coordinate headers while continuing to omit cookies and authentication values.

A retry from a new temporary Selenium profile at 18:18 UTC on 6 October captured the same operation returning HTTP 200 with `totalVendors: 553` at the same coordinates. Its sanitized request headers include `apollographql-client-name: web`, `apollographql-client-version` and `app-version` `VENDOR-LIST-MICROFRONTEND.26.41.0002`, `display-context: RLP`, `locale: en_BD`, `platform: web`, `x-global-entity-id: FP_BD`, and `x-platform: web`. These exact headers and the request/response body are saved in `research_artifacts/foodpanda/public-api-retry_20261006T181802Z.json`. Replaying that exact request body and safe headers from the backend still returned HTTP 200 with zero vendors. A browser fetch from the app's localhost origin also returned HTTP 200 with zero vendors, so CORS itself was not blocking access. The listing response therefore depends on additional Foodpanda page context that the app cannot reproduce from the observed public request alone; no cookies or authentication values were copied into the app.

These endpoints are undocumented site-facing routes, not a supported production contract. No review export or review-text payload was established.

## Foodi

### Customer flow and visible data

1. The landing page offers **Locate me** and **Find Food**. **Find Food** opens `/restaurants?type=delivery`.
2. The delivery listing has service tabs for Food Delivery, Pickup, and Flowers, plus sign-in/sign-up entry points.
3. The filter set includes distance, top reviewed, top selling, meal type/time, delivery time, and cuisine. The list also has deal and cuisine sections.
4. Restaurant cards may show availability or temporarily unavailable state, next opening time, order-for-later state, delivery-time range, restaurant name, price level, cuisine, rating/count, fee, and promotion badges.
5. A public outlet detail page has a restaurant name, pre-order/availability, **More Info**, delivery fee, minimum order, distance, delivery estimate, cuisine tags, offer summary, and menu categories/items/prices. The sampled outlet displayed **No reviews yet**; this does not establish whether other outlets expose reviews.

### Public-page requests observed

| Method | Host | Path | Seen in flow |
|---|---|---|---|
| GET | `api.foodibd.com` | `/restaurants-go/api/v1/all-branch` | Restaurant listing data |
| GET | `api.foodibd.com` | `/restaurants-go/api/v1/cuisines` | Cuisine options |
| POST | `api.foodibd.com` | `/restaurants/api/UserFindFood/AllTypeFilter` | Delivery restaurant listing/filter request |
| POST | `api.foodibd.com` | `/restaurants/api/UserFindFood/UserAddressValidate` | Delivery-area validation |
| GET | `api.foodibd.com` | `/system-operations/api/Zone/GetZoneWithinLatLong` | Delivery-zone resolution |
| GET | `api.foodibd.com` | `/maps/reverse` | Reverse geocoding/location display |
| GET | `api.foodibd.com` | `/fas/api/v1/search/suggestion` | Search suggestions |
| GET | `api.foodibd.com` | `/restaurant-menu/api/v1/branch-details/web` | Outlet detail/menu page |
| GET | `api.foodibd.com` | `/restaurants-go/api/v1/all-info-banner` | Listing page content |
| GET | `api.foodibd.com` | `/restaurants-go/api/v1/campaigns` | Campaign/deal content |
| GET | `api.foodibd.com` | `/restaurants-go/api/v1/promotions` | Promotion content |
| GET | `api.foodibd.com` | `/restaurants-go/api/v1/featured-foods` | Featured-food content; one observed response was gone (410) |
| GET | `api.foodibd.com` | `/restaurants/api/UserHomePage/GetCitywiseRestaurantCount` | Homepage city counts |
| GET | `api.foodibd.com` | `/restaurants/api/Vertical/verticals` | Service verticals |
| GET | `api.foodibd.com` | `/system-operations/api/ThematicSetting/ThematicColor` | Site theme configuration |

### Request and response shapes

- `POST /restaurants/api/UserFindFood/AllTypeFilter` was observed with HTTP 200 in an earlier public listing flow. Its request shape was `{ isDelivery: boolean, userLocation: { latitude: number, longitude: number } }`. The response wrapper keys were `status`, `message`, and `data`; `data` included `filterSortColumnList`, `mealType`, and `allPopularSearches`.
- `POST /restaurants/api/UserFindFood/UserAddressValidate` was observed with HTTP 200. Its request shape contains `branchId`, `userLatitude`, `userLongitude`, `isDelivery`, `isPickUp`, and `isFlower`; the response wrapper keys were `status`, `message`, and `data`.
- `GET /restaurants-go/api/v1/all-branch` returned HTTP 200 with a `data/message/status` wrapper in the current capture. Its `data` contains `branches`, `promoCodes`, `totalBranch`, `totalPage`, and `page`. Duplicate calls also returned 401 in that session.
- `GET /restaurant-menu/api/v1/branch-details/web` returned HTTP 200. The response wrapper keys are `data`, `isSuccess`, `status`, `message`, and `errors`. The `data` object includes outlet identity/location, delivery/minimum-order fields, rating counts, service flags, cuisines, working hours, categories, and popular items. Its full captured response is in the Foodi JSON artifact.
- Foodi search suggestions use a `message/status/code/data` wrapper; suggestion entries expose `shopType` and `suggestion`.

The current capture contains successful `AllTypeFilter`, `all-branch`, and outlet-detail bodies, along with location/search responses. Duplicate calls also include 401 or preflight-only entries. These are session samples, not a stable integration specification.

## App data and UX implications

- Treat an app-selected map point as input to provider-specific location resolution, not proof of delivery coverage. Show each provider's availability independently and report when one source has no result.
- The app now sends the selected pin's latitude and longitude to Foodi's captured `/restaurants-go/api/v1/all-branch` request and foodpanda's captured `GetVendorListPage` GraphQL operation. It does not use Selenium at runtime or fall back to saved listings. Foodi branch results include exact coordinates; foodpanda GraphQL listing components do not include them, so the app does not invent foodpanda pins. Neither app adapter filters by availability, so provider-returned closed or temporarily unavailable entries remain visible. Selenium page-origin requests returned 1,160 and 553 vendors at `23.803782, 90.414964`, while exact backend replays and an app-origin browser request returned zero; Foodpanda listings remain unavailable in the app until that page-context dependency is resolved.
- Foodi's public bundle shows the normal anonymous request flow: send `sxsrf`, read `cf-ray-status-id-tn` from the initial 401 response, double-base64 it, then retry the same request with the returned `sxsrf` value. The app implements this handshake; the live API returned 53 branches for the tested pin at 23.7069, 90.4952. foodpanda's successful Selenium page-context GraphQL capture returned 1,160 vendors at its page coordinates, but direct backend requests at those exact coordinates returned `totalVendors: 0`; a later fresh-profile page load was denied. Its separate vendor gateway previously returned HTTP 403 `Invalid or null Client Id`. The app reports empty/error states instead of showing stale sample listings. Captured responses remain research artifacts only.
- The project's Foodi collector uses `/restaurants/api/Review/GetAllReviewsByBranchId` with `branchId`, `itemsPerPage`, and `pageNumber`. The app now calls that same API for a selected Foodi restaurant, using the same `sxsrf` handshake, and runs XLM-R on up to 100 recent written reviews in memory. Blank reviews and the known one-tap feedback phrases are omitted; user, avatar, and order fields are not retained or returned to the browser. A live check for branch 436 returned 385 total ratings with review text on its first page.
- Foodi's review API integration is connected to restaurant details. The available foodpanda API artifacts do not establish a review-text route, so foodpanda review analysis remains unavailable. The app does not use the saved dataset rows for review predictions.
- The canonical restaurant entity should use a composite key such as `(provider, provider_outlet_id)`. Keep provider names/IDs, URLs, location, service mode, open state, provider rating/count, ETA, fee, price band, cuisines, and offers as source-specific fields with `observed_at` timestamps.
- A provider may return a chain, branch, or outlet. Do not deduplicate by name alone; retain separate branch records until address/coordinates or provider mapping confirm identity.
- Ranking by what reviews say requires review-level provenance (provider, outlet, review ID, timestamp, language, rating, and permitted retention). The Foodi review route provides comment text; the app currently holds fetched text only in memory while it predicts sentiment.
- Owner analytics require an owner-authorized connection and access scoped to that owner's outlets. Public marketplace ratings are not enough for private complaint alerts or review snippets.
- Build provider adapters behind a normalized interface so each approved source can be enabled independently. Keep unavailable, stale, and unauthorized states explicit in the UI.

## Official integration references

- [Foodi Partner Gateway](https://integration.foodibd.com/) documents partner onboarding and partner operations such as catalog, products, and orders. It does not establish an all-customer restaurant-search or review-export feed.
- [foodpanda Partner API](https://developer.foodpanda.com/api-specifications) documents partner/vendor catalog, order, promotion, and management integrations. It does not establish a city-wide consumer search or review-export feed.
- [foodpanda Bangladesh terms](https://www.foodpanda.com.bd/contents/terms-and-conditions.htm) describe address-dependent availability and platform restrictions. Get explicit written authorization for review collection, sentiment analysis, retention, and display before connecting review data.

## Next integration steps

1. Ask each platform for a written integration route that covers area-based restaurant discovery and outlet identifiers.
2. Ask separately for review access, rating definitions/counts, pagination, update cadence, language coverage, deletion handling, permitted sentiment analysis, retention, and display rights.
3. Confirm whether a user-selected coordinate can be sent for delivery-zone checks and what address/location fields may be retained.
4. Replace the prototype's observed-route adapters with stable provider-authorized discovery APIs when available. The current adapters attempt the captured public listing operations and surface authorization/context failures directly; they do not replay saved responses.
