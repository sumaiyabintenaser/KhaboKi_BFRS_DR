# Ruchi restaurant finder

**15 October 2026 foodpanda reviews:** Foodpanda written reviews are now connected through the observed `https://reviews-api-bd.fd-api.com/reviews/vendor/{code}` endpoint (`global_entity_id=FP_BD`, `limit=50`, `has_dish=true`, optional `nextPageKey`). Selecting a foodpanda restaurant analyzes up to 10 nonblank comments, with at most two review-page requests to fill the sample. The adapter uses the `overall` star rating, never the rider rating; it returns only comment text, stars, date, and model results, with no reviewer identities. Explanations, filters, and customer/owner insights use the same path as Foodi. Older notes below saying foodpanda review analysis is unavailable describe the pre-integration state. Regression tests: `python Codes/webapp/research_tools/test_foodpanda_reviews.py`.

**Restaurant insights:** Selecting a supported restaurant now shows customer and owner summary tabs above its review filters after analysis completes. Summaries use the full loaded sample of up to 10 written reviews, without another model or network request. The customer tab shows mean label score, mood breakdown, explanation-word counts, and a trend only when at least six dated reviews can form distinct older/newer groups (±0.25 mood points is stable). The owner tab shows negative share, negative-label supporting words, fixed keyword themes, star/text mismatches, and up to three negative reviews with at least 70% confidence. “Show review” clears conflicting filters and selects that review's actual mood. Explanation effects are interpreted relative to their target class, with a minimum positive effect of 0.02 and at most one count per word per review. These are small-sample model signals, not verified topic sentiment or population estimates. Run `node Codes/webapp/research_tools/test_restaurant_insights.cjs` and `python Codes/webapp/research_tools/check_insights_ui.py` for calculation and browser checks.

**Foodpanda map coordinates:** The backend now enriches listing records using the observed `GetRestaurantDetailsPage` operation. It caches verified outlet coordinates for six hours, runs at most four detail lookups concurrently, and limits each listing request's enrichment wait to 12 seconds. Failed lookups preserve the list entry without inventing a pin. A live test resolved all 57 first-page restaurants. Opening foodpanda's “See reviews” control encountered human verification, so written-review inference for that provider is still not connected.

**14 October 2026 foodpanda fix:** Live backend listings now work after adding both `perseus-client-id` and `perseus-session-id`, generated as anonymous UUIDs by the server. Earlier notes below about empty foodpanda backend results describe the pre-fix state. Current live checks returned 56–57 unique restaurants per first page across three Dhaka locations; the provider's total count is larger and pagination is not yet implemented. No browser cookies or API keys are required by the tested listing call. Foodpanda review-text analysis is still unavailable. See the dated resolution in `INTEGRATION_RESEARCH.md` and the regression/browser checks in `research_tools`.

Ruchi is a no-login restaurant discovery prototype. The map fills the screen, with location and restaurant search, provider listings, filters, and restaurant details floating above it. It sends the selected map coordinates to the Foodi branch-list API and the foodpanda `GetVendorListPage` GraphQL operation documented in the research captures. It does not substitute saved restaurant samples when the live APIs fail.

## Run locally

For the redesigned KhaboKi frontend on Windows, run `Codes/webapp/start.ps1` from PowerShell. This enables live providers even if the terminal inherited `RUCHI_LIVE_PROVIDERS=0`. Open http://localhost:4173 (not a static file or a separate Live Server).

The frontend loads nearby restaurants at the initial Dhaka pin and reloads after a map click, GPS location, or successful area search. The restaurant panel supports name/cuisine search and provider filters. Select a card or map marker for details and up to 10 recent Foodi review analyses; reviews are loaded on selection in this frontend. Missing provider coordinates are not plotted. Empty or failed providers are reported alongside available results. The older automatic analysis-wave behavior described below belongs to `legacy_frontend`.

From the project root, run:

    python Codes/webapp/server.py

Open http://localhost:4173. The app starts with a Dhaka map point; use browser location, area search, or click and drag the pin to change it. Scroll over the map or use the plus/minus controls to zoom. Filter listings to Foodi, foodpanda, or both, then search by restaurant name or listed cuisine. Restaurant details and available review summaries open in a floating map-side panel. The app does not filter out closed or temporarily unavailable restaurants.

Area search uses OpenStreetMap Nominatim if NOMINATIM_CONTACT is set to a real, monitored email. Without that setting, use GPS or drop a map pin. See the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) and [OSM tile policy](https://operations.osmfoundation.org/policies/tiles/).

## What the captured data supports

- Foodi returned 12 restaurant branches for the captured Dhanmondi map point. These records include outlet coordinates, cuisine, distance, provider star rating/count, price range, delivery estimate, and delivery charge.
- Fresh Selenium homepage captures returned 1,160 and 553 total foodpanda vendors at `23.803782, 90.414964`. The normal address suggestion was unavailable during those captures, so they do not prove delivery coverage for a manually selected pin. Foodpanda’s listing components do not include outlet coordinates, so the app does not invent foodpanda map pins.
- Foodi's collected `GetAllReviewsByBranchId` workflow starts automatically after nearby listings load. An expanding map wave reaches Foodi branches in order of distance from the selected pin and adds each one to a bounded queue. Each check analyzes up to 10 recent written comments, excluding blanks and known one-tap feedback; review text and reviewer identifiers are not stored. No training dataset rows are loaded by the app.
- The floating restaurant detail panel shows the review mood breakdown, positive and negative shares, an overall 0-100 review mood score, recent month-by-month positive share, star/review differences, and top good and bad words. These summarize only the up to 10 recent written comments checked for that branch; Foodi's star rating remains separate.
- Word-level leave-one-out explanations are computed for the selected restaurant's checked reviews and summarized as top good and bad words. The word lists reflect signals from those recent comments and may be sparse when few reviews contain clear positive or negative language.
- Restaurant cards update as the automatic wave checks nearby Foodi listings. Opening a Foodi listing moves its check to the front of the pending queue. The queue runs one at a time on low-resource devices, two at a time on typical devices, and up to three at a time on higher-resource devices; it pauses starting new checks while the browser tab is hidden. Foodpanda cards show no review mood because its connected listing workflow provides no review text. The standalone Review Checker accepts one or multiple user-supplied reviews and returns a separate result for each.
- The local XLM-R final refit runs on eligible live Foodi review comments when a restaurant is selected. Only the model package is loaded; the training datasets are not used by the app. Review text is processed in memory and not stored.
- The app is unauthenticated. Owner authentication and automatic private owner analytics are not implemented. Model results appear only for text supplied by the user; they are not attributed to Foodi/foodpanda.

Foodi's public client uses a short-lived `sxsrf` handshake after the initial `invalid attempt to access` response. The app follows that client flow for both live branch listings and review pages; the tested pin at 23.7069, 90.4952 returned 53 restaurants. Foodpanda's `GetVendorListPage` returned 1,160 and 553 vendors in successful Selenium page captures, but both exact backend replays and a browser request from the app's localhost origin returned zero; another fresh-profile Selenium load hit an access-denied page and the capture stopped. Until that page-context difference is resolved, the app reports the empty live result instead of substituting captured listings. See `INTEGRATION_RESEARCH.md` and the dated captures under `research_artifacts/foodpanda/`. When a provider API returns closed or temporarily unavailable entries, the app keeps them.

The model defaults to D:\CapstoneC_Kaggle\best_models\final_xlmr_refit and loads on the first inference request. Set RUCHI_MODEL_DIR if the package is stored elsewhere. The backend uses CUDA when available and otherwise falls back to CPU. No inference runs against a provider rating alone because ratings are not review text.

## Sentiment and explainability method notes

The deployed model is the final XLM-R refit documented in `Codes/analysis/final_model_20261004/README.md`, with 91.54% test accuracy and 0.9040 test Macro F1 on the project's held-out labels. The app runs inference on current provider comments; it does not load the training dataset. Its label is text sentiment, while provider stars remain a separate signal.

`Codes/notebooks/CAPSTONE_C_GEN_P5_EXPLAINABILITY.md` describes a Phase 5 notebook plan with integrated gradients, gradient x input, occlusion, Kernel SHAP, and LIME. The matching notebook at the current project state has zero executed cells and no saved outputs, so its proposed SHAP analysis is not an executed result. The preprocessing audit does contain bounded integrated-gradient outputs for an earlier XLM-R experiment (`Codes/analysis/preprocessing_results_audit/contraction_expansion_with_xlm_roberta/explainability/`); that run reports 15 class explanations and 14 completeness failures, and it is not the deployed final refit. For those reasons, the web app uses per-review word occlusion computed directly against the deployed model rather than presenting either result as SHAP.

The server uses the observed provider API request shapes, with selected-pin coordinates. The provider responses captured during reconnaissance document those operations; direct server availability remains limited as described above. Full request/response evidence is in [INTEGRATION_RESEARCH.md](INTEGRATION_RESEARCH.md) and the linked provider captures.

## To do: multilingual restaurant search

- [ ] Audit the available review-analysis fields to confirm they support dish- and topic-level search (such as price, portion size, and spiciness). Overall sentiment and word-level explanations alone are not sufficient search signals.
- [ ] Define a normalized query format for dish and preference extraction.
- [ ] Build a labeled query set covering Bangla, Banglish, English, mixed-language phrasing, and common spelling variations.
- [ ] Prototype a multilingual query parser and evaluate it on that set; consider fine-tuning only if the baseline has recurring errors.
- [ ] Rank nearby restaurants using parsed preferences, review evidence/counts, and distance.
- [ ] If the prototype works, package the parser with XLM-R in the Kaggle inference notebook and connect backend request handling to the notebook restart/resume workflow.

## Research artifacts

- [Foodi public-flow responses](research_artifacts/foodi/public-api-responses.json)
- [Foodpanda public-flow responses](research_artifacts/foodpanda/public-api-responses.json)
- [Foodpanda earlier verification checkpoint](research_artifacts/foodpanda/public-api-checkpoint.json)
- [Selenium capture helper](research_tools/capture_public_responses.py)
- [Provider listing snapshot extracted for research](research_artifacts/provider-listing-snapshot.json) (not used as app results)

The public partner references are [Foodi Partner Gateway](https://integration.foodibd.com/) and [foodpanda Partner API](https://developer.foodpanda.com/api-specifications). Neither capture established customer review-text export.
