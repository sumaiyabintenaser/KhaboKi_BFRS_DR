"""Small local server for the KhaboKi web prototype."""
from __future__ import annotations

import json
import math
import os
import sys
import time
import base64
import uuid
import re
from concurrent.futures import ThreadPoolExecutor, wait
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock, RLock
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlparse
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from inference import ENGINE  # noqa: E402  (cached, preloaded model)

LIVE_PROVIDERS = os.environ.get("RUCHI_LIVE_PROVIDERS", "1") != "0"
FOODPANDA_CLIENT_VERSION = "VENDOR-LIST-MICROFRONTEND.26.42.0002"
# Anonymous correlation IDs required together by the public listing client.
# Generate our own per server process; never copy user/browser session values.
FOODPANDA_CLIENT_ID = str(uuid.uuid4())
FOODPANDA_SESSION_ID = str(uuid.uuid4())
FOODPANDA_LOCATION_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="foodpanda-location")
FOODPANDA_LOCATIONS = {}
FOODPANDA_LOCATION_LOCK = Lock()
MODEL_DIR = Path(os.environ.get("RUCHI_MODEL_DIR", r"D:\CapstoneC_Kaggle\best_models\final_xlmr_refit"))
MODEL_LIBRARY = ROOT.parent / "analysis" / "phase4_build" / "lib"
NOMINATIM_CONTACT = os.environ.get("NOMINATIM_CONTACT", "").strip()
GEOCODE_CACHE: dict[str, dict] = {}
GEOCODE_LOCK = Lock()
LAST_GEOCODE_AT = 0.0
MODEL_LOCK = RLock()
MODEL_STATE: dict = {}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    @staticmethod
    def distance_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
        radius = 6371.0
        p1, p2 = math.radians(lat1), math.radians(lat2)
        dp = math.radians(lat2 - lat1)
        dl = math.radians(lng2 - lng1)
        value = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
        return radius * 2 * math.atan2(math.sqrt(value), math.sqrt(1 - value))

    @staticmethod
    def api_json(url: str, *, method: str = "GET", body: dict | None = None, headers: dict | None = None) -> dict:
        payload = json.dumps(body).encode("utf-8") if body is not None else None
        request_headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/153.0.0.0 Safari/537.36",
            "Accept": "application/json, text/plain, */*",
            "Origin": "https://foodibd.com" if "foodibd.com" in url else "https://www.foodpanda.com.bd",
            "Referer": "https://foodibd.com/" if "foodibd.com" in url else "https://www.foodpanda.com.bd/",
        }
        if payload is not None:
            request_headers["Content-Type"] = "application/json"
        if "api.foodibd.com" in url:
            # Match Foodi's public web client: the first request bootstraps a
            # short-lived sxsrf value, then the same listing request is retried.
            request_headers["sxsrf"] = ""
        request_headers.update(headers or {})
        request = Request(url, data=payload, headers=request_headers, method=method)
        try:
            with urlopen(request, timeout=20) as response:
                result = json.loads(response.read().decode("utf-8"))
        except HTTPError as exc:
            challenge = next((value for key, value in exc.headers.items() if key.lower() == "cf-ray-status-id-tn"), None)
            if challenge and "api.foodibd.com" in url:
                exc.close()
                request_headers["sxsrf"] = base64.b64encode(base64.b64encode(challenge.encode("ascii"))).decode("ascii")
                retry = Request(url, data=payload, headers=request_headers, method=method)
                try:
                    with urlopen(retry, timeout=20) as response:
                        result = json.loads(response.read().decode("utf-8"))
                except HTTPError as retry_error:
                    content = retry_error.read().decode("utf-8", "replace")
                    try:
                        detail = json.loads(content)
                        detail = detail.get("error_msg") or detail.get("message") or ""
                    except json.JSONDecodeError:
                        detail = ""
                    raise RuntimeError(f"HTTP {retry_error.code}" + (f": {detail}" if detail else "")) from retry_error
                else:
                    if not isinstance(result, dict):
                        raise ValueError("Provider API returned an unexpected response.")
                    return result
            content = exc.read().decode("utf-8", "replace")
            try:
                detail = json.loads(content)
                detail = detail.get("error_msg") or detail.get("message") or detail.get("detail") or ""
            except json.JSONDecodeError:
                detail = "verification checkpoint" if "captcha" in content.lower() or "denied" in content.lower() else ""
            raise RuntimeError(f"HTTP {exc.code}" + (f": {detail}" if detail else "")) from exc
        if not isinstance(result, dict):
            raise ValueError("Provider API returned an unexpected response.")
        return result

    def foodi_listings(self, latitude: float, longitude: float) -> tuple[list[dict], dict]:
        rows: list[dict] = []
        page = 1
        while page <= 20:
            query = urlencode({
                "orderType": "1", "userLatitude": latitude, "userLongitude": longitude,
                "page": page, "limit": 30,
            })
            payload = self.api_json(f"https://api.foodibd.com/restaurants-go/api/v1/all-branch?{query}")
            data = payload.get("data") or {}
            page_rows = data.get("branches") or []
            rows.extend(row for row in page_rows if isinstance(row, dict))
            total_pages = int(data.get("totalPage") or 1)
            if not page_rows or page >= total_pages:
                break
            page += 1
        normalized = []
        for row in rows:
            point = row.get("location") or {}
            normalized.append({
                **row,
                "provider": "Foodi",
                "latitude": point.get("latitude"),
                "longitude": point.get("longitude"),
                "cuisines": row.get("cuisineList") or [row.get("primaryCuisine")],
                "deliveryMin": row.get("totalDeliveryTime") or row.get("deliveryTime"),
                "availability": "Temporarily unavailable" if row.get("isTemporary") else "Listed",
                "url": f"https://foodibd.com/restaurant/{row.get('id')}",
            })
        return normalized, {"status": "live", "count": len(normalized)}

    @staticmethod
    def panda_vendor_nodes(value):
        found = []
        if isinstance(value, dict):
            if value.get("__typename") == "VendorData":
                found.append(value)
            else:
                for child in value.values():
                    found.extend(Handler.panda_vendor_nodes(child))
        elif isinstance(value, list):
            for child in value:
                found.extend(Handler.panda_vendor_nodes(child))
        return found

    def foodpanda_listings(self, latitude: float, longitude: float) -> tuple[list[dict], dict]:
        body = {
            "operationName": "GetVendorListPage",
            "variables": {"input": {
                "expeditionType": "DELIVERY", "latitude": latitude, "locale": "en_BD",
                "longitude": longitude, "customerType": "B2C",
                "featureFlags": [
                    {"name": "dynamic-pricing-indicator", "value": "Variant"},
                    {"name": "saver-delivery-upper-funnel", "value": "Variation1"},
                    {"name": "pd-mp-homescreen-full-federation-listing", "value": "Control"},
                    {"name": "vdp_citadel-tech-integration", "value": "Control"},
                    {"name": "pd-mp-slp-replatform-federated", "value": "Variation1"},
                ],
                "languageId": 1, "page": "RESTAURANT_LANDING_PAGE",
            }},
            "extensions": {
                "clientLibrary": {"name": "@apollo/client", "version": "4.0.12"},
                "persistedQuery": {"version": 1, "sha256Hash": "436d223f6c2c0d2ca1fbeec085e811183017e654394f75be55740ce2f9fff278"},
            },
        }
        headers = {
            "Accept": "application/graphql-response+json,application/json;q=0.9",
            "apollographql-client-name": "web",
            "apollographql-client-version": FOODPANDA_CLIENT_VERSION,
            "app-version": FOODPANDA_CLIENT_VERSION,
            "customer-latitude": str(latitude),
            "customer-longitude": str(longitude),
            "display-context": "RLP",
            "locale": "en_BD",
            "platform": "web",
            "x-apollo-operation-name": "GetVendorListPage",
            "x-global-entity-id": "FP_BD",
            "x-platform": "web",
            "perseus-client-id": FOODPANDA_CLIENT_ID,
            "perseus-session-id": FOODPANDA_SESSION_ID,
        }
        payload = self.api_json("https://bd.fd-api.com/graphql", method="POST", body=body, headers=headers)
        errors = payload.get("errors") or []
        if errors:
            raise ValueError("foodpanda API: " + "; ".join(str(row.get("message", "request failed")) for row in errors[:2]))
        data = payload.get("data")
        page = data.get("vendorListingPage") if isinstance(data, dict) else None
        if not isinstance(page, dict) or not isinstance(page.get("components"), list):
            raise ValueError("foodpanda returned an unexpected listing response; vendorListingPage.components is missing.")
        vendors = self.panda_vendor_nodes(page["components"])
        if not vendors and any(component.get("__typename") == "VendorListingPageFrontendComponent"
                               for component in page["components"] if isinstance(component, dict)):
            return [], {
                "status": "error", "count": 0, "total": page.get("totalVendors", 0),
                "code": "listing_context_unresolved",
                "message": "foodpanda returned page placeholders without restaurant data. Additional website context may be required; the cause is not yet confirmed. This does not establish zero coverage.",
            }
        normalized = []
        seen = set()
        for row in vendors:
            code = row.get("code")
            if not code or code in seen:
                continue
            seen.add(code)
            availability = row.get("availability") or {}
            duration = ((row.get("timeEstimations") or {}).get("delivery") or {}).get("duration") or {}
            tile = row.get("vendorTile") or {}
            info = tile.get("vendorInfo") or []
            cuisines = []
            for group in info:
                if isinstance(group, list):
                    for item in group:
                        if isinstance(item, dict) and item.get("id") in {"VENDOR_INFO_CUISINE", "VENDOR_INFO_CUISINES", "CUISINES"}:
                            cuisines.extend(text.get("text", "") for text in item.get("elements", []) if text.get("text"))
            rating = row.get("vendorRating") or {}
            normalized.append({
                "id": code, "name": row.get("name"), "provider": "foodpanda",
                "rating": rating.get("value"), "ratingCount": rating.get("count"),
                "distance": (availability.get("distanceInMeters") / 1000) if availability.get("distanceInMeters") is not None else None,
                "deliveryMin": duration.get("lowerLimitInMinutes"),
                "deliveryMax": duration.get("upperLimitInMinutes"),
                "priceLevel": (row.get("vendorBudget") or {}).get("budget"),
                "cuisines": cuisines, "availability": availability.get("status") or "Status not provided",
                "latitude": None, "longitude": None,
                "urlKey": row.get("urlKey"),
                "url": f"https://www.foodpanda.com.bd/restaurant/{code}/{row.get('urlKey')}",
            })
        self.foodpanda_locations(normalized, latitude, longitude)
        return normalized, {"status": "live" if normalized else "empty", "count": len(normalized), "total": page.get("totalVendors", 0),
                            "mapped": sum(row["latitude"] is not None for row in normalized)}

    def foodpanda_location(self, code: str, latitude: float, longitude: float):
        with FOODPANDA_LOCATION_LOCK:
            cached = FOODPANDA_LOCATIONS.get(code)
            if cached and cached[0] > time.monotonic():
                return cached[1]
        point = None
        try:
            payload = self.api_json("https://bd.fd-api.com/graphql", method="POST", body={
                "operationName": "GetRestaurantDetailsPage",
                "variables": {
                    "input": {"code": code, "expeditionType": "DELIVERY"},
                    "restaurantMenuFilter": {"expeditionType": "DELIVERY"},
                    "recommendationInput": {"expeditionType": "DELIVERY", "isMealForOne": False},
                    "discountedPriceInput": {"expeditionType": "DELIVERY"},
                },
                "extensions": {"persistedQuery": {"version": 1, "sha256Hash": "2f099c32bbbb7df71dfe835ac6023583b968d3d86be315de4cdc7fd659de1b28"}},
            }, headers={
                "apollographql-client-name": "web",
                "apollographql-client-version": "VENDOR-DETAILS-MICROFRONTEND.26.42.0025",
                "app-version": "VENDOR-DETAILS-MICROFRONTEND.26.42.0025",
                "display-context": "RESTAURANT_DETAIL_PAGE", "locale": "en_BD", "platform": "web_frontend",
                "x-global-entity-id": "FP_BD", "x-platform": "web",
                "x-apollo-operation-name": "GetRestaurantDetailsPage",
                "customer-latitude": str(latitude), "customer-longitude": str(longitude),
                "perseus-client-id": FOODPANDA_CLIENT_ID, "perseus-session-id": FOODPANDA_SESSION_ID,
            })
            vendor = ((payload.get("data") or {}).get("restaurantDetailsPage") or {}).get("vendorData") or {}
            location = vendor.get("location") or {}
            lat, lng = location.get("latitude"), location.get("longitude")
            if vendor.get("code") == code and lat is not None and lng is not None:
                lat, lng = float(lat), float(lng)
                if math.isfinite(lat) and math.isfinite(lng) and -90 <= lat <= 90 and -180 <= lng <= 180:
                    point = {"latitude": lat, "longitude": lng}
        except Exception:
            # A failed detail call must not discard otherwise valid listings.
            pass
        with FOODPANDA_LOCATION_LOCK:
            if len(FOODPANDA_LOCATIONS) >= 2000:
                FOODPANDA_LOCATIONS.clear()
            FOODPANDA_LOCATIONS[code] = (time.monotonic() + (21600 if point else 60), point)
        return point

    def foodpanda_locations(self, rows, latitude, longitude):
        pending = {}
        for row in rows:
            with FOODPANDA_LOCATION_LOCK:
                cached = FOODPANDA_LOCATIONS.get(row["id"])
            if cached and cached[0] > time.monotonic():
                if cached[1]:
                    row.update(cached[1])
            else:
                pending[FOODPANDA_LOCATION_POOL.submit(self.foodpanda_location, row["id"], latitude, longitude)] = row
        if not pending:
            return
        completed, unfinished = wait(pending, timeout=12)
        for future in completed:
            point = future.result()
            if point:
                pending[future].update(point)
        for future in unfinished:
            future.cancel()

    def foodi_review_page(self, branch_id: int, page: int, limit: int = 50) -> dict:
        query = {"branchId": branch_id, "itemsPerPage": limit}
        if page > 1:
            query["pageNumber"] = page
        url = "https://api.foodibd.com/restaurants/api/Review/GetAllReviewsByBranchId?" + urlencode(query)
        payload = self.api_json(url)
        if payload.get("status") is not True:
            message = str(payload.get("message") or "Review API returned no data")
            if message.casefold() in {"no data found", "no reviews found"}:
                return {"data": {"reviews": [], "totalPages": 0, "totalItems": 0, "averageRating": 0, "totalRating": 0, "ratingDetails": {}}}
            raise RuntimeError(message)
        data = payload.get("data")
        if not isinstance(data, dict) or not isinstance(data.get("reviews"), list):
            raise ValueError("Foodi review API returned an unexpected response shape.")
        return data

    def live_foodi_review_analysis(self, branch_id: int, limit: int = 10) -> dict:
        limit = max(1, min(10, int(limit)))
        first = self.foodi_review_page(branch_id, 1, 50)
        aggregate = {
            "averageRating": first.get("averageRating"),
            "totalRating": first.get("totalRating"),
            "ratingDetails": first.get("ratingDetails") or {},
            "totalItems": first.get("totalItems", 0),
        }
        raw_reviews = list(first.get("reviews") or [])
        pages = int(first.get("totalPages") or 1)
        for page in range(2, min(pages, 2) + 1):
            if len(raw_reviews) >= limit:
                break
            payload = self.foodi_review_page(branch_id, page, 50)
            raw_reviews.extend(payload.get("reviews") or [])

        # Match the review corpus' text-only analysis scope: ignore blank
        # ratings and the known one-tap feedback phrases. Never return the
        # provider's reviewer, avatar, user, or order identifiers.
        one_tap_feedback = {"food quality", "well packaged", "too slow", "not worth price"}
        reviews = []
        ignored_quick_feedback = 0
        for row in raw_reviews:
            text = " ".join(str(row.get("reviewComment") or "").split())
            if not text:
                continue
            if text.casefold() in one_tap_feedback:
                ignored_quick_feedback += 1
                continue
            reviews.append({
                "text": text[:4000],
                "stars": row.get("ratingForBranch"),
                "createdAt": row.get("createdAt"),
            })
            if len(reviews) >= limit:
                break

        classes = self.analyze_live_review_rows(reviews)

        return {
            "provider": "Foodi",
            "branchId": branch_id,
            "model": "XLM-R final refit · nb61_final_refit",
            "class_order": classes,
            "source": "live_foodi_review_api",
            "review_count": aggregate["totalItems"],
            "analyzed_count": len(reviews),
            "valid_review_count": len(reviews),
            "ignored_quick_feedback": ignored_quick_feedback,
            "rating_summary": aggregate,
            "reviews": reviews,
            "stored": False,
        }

    def foodpanda_review_page(self, vendor_code: str, page_key: str | None = None) -> dict:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", vendor_code):
            raise ValueError("A valid foodpanda vendor code is required.")
        query = {"global_entity_id": "FP_BD", "limit": 50, "has_dish": "true"}
        if page_key:
            query["nextPageKey"] = page_key
        payload = self.api_json(
            f"https://reviews-api-bd.fd-api.com/reviews/vendor/{vendor_code}?{urlencode(query)}",
            headers={"perseus-client-id": FOODPANDA_CLIENT_ID, "perseus-session-id": FOODPANDA_SESSION_ID},
        )
        if not isinstance(payload.get("data"), list):
            raise ValueError("foodpanda returned an unexpected review response.")
        return payload

    def live_foodpanda_review_analysis(self, vendor_code: str, limit: int = 10) -> dict:
        limit = max(1, min(10, int(limit)))
        reviews, seen = [], set()
        page_key = None
        for _ in range(2):
            payload = self.foodpanda_review_page(vendor_code, page_key)
            for row in payload["data"]:
                if not isinstance(row, dict) or not isinstance(row.get("text"), str):
                    continue
                text = " ".join(row["text"].split())
                if not text:
                    continue
                key = row.get("uuid") or (text, row.get("createdAt"))
                if key in seen:
                    continue
                seen.add(key)
                stars = next((r.get("score") for r in (row.get("ratings") or [])
                              if isinstance(r, dict) and r.get("topic") == "overall"), None)
                try:
                    stars = float(stars) if stars is not None and 1 <= float(stars) <= 5 else None
                except (TypeError, ValueError):
                    stars = None
                reviews.append({"text": text[:4000], "stars": stars, "createdAt": row.get("createdAt")})
                if len(reviews) >= limit:
                    break
            next_key = payload.get("pageKey")
            if len(reviews) >= limit or not isinstance(next_key, str) or not next_key or next_key == page_key:
                break
            page_key = next_key
        classes = self.analyze_live_review_rows(reviews)
        return {
            "provider": "foodpanda", "vendorCode": vendor_code,
            "model": "XLM-R final refit · nb61_final_refit", "class_order": classes,
            "source": "live_foodpanda_review_api", "review_count": None,
            "analyzed_count": len(reviews), "valid_review_count": len(reviews),
            "reviews": reviews, "stored": False,
        }

    def analyze_live_review_rows(self, reviews: list[dict]) -> list[str]:
        """Apply the same text model and explanations to either provider's comments."""
        if not reviews:
            return ["Very Bad", "Bad", "Neutral", "Good", "Very Good"]
        probs = ENGINE.predict([row["text"] for row in reviews])
        classes = ENGINE.classes
        for row, values in zip(reviews, probs):
            index = max(range(len(values)), key=values.__getitem__)
            row["label"] = classes[index]
            row["confidence"] = values[index]
            row["probabilities"] = dict(zip(classes, values))
        self.explain_live_reviews(None, reviews, classes)
        return classes

    @staticmethod
    def explain_live_reviews(state: dict, reviews: list[dict], classes: list[str], max_reviews: int = 10) -> None:
        """Explain a few live predictions with word-level leave-one-out occlusion.

        This follows the occlusion family evaluated by the explainability notebook,
        but is recomputed for each live review using the deployed final refit.
        It deliberately does not claim SHAP or causal feature effects.
        """
        if not reviews:
            return

        # Pick the clearest example from the negative, neutral, and positive bands.
        bands = {
            "negative": {"Very Bad", "Bad"},
            "neutral": {"Neutral"},
            "positive": {"Good", "Very Good"},
        }
        selected: list[int] = []
        for labels in bands.values():
            candidates = [i for i, row in enumerate(reviews) if row.get("label") in labels and row.get("text")]
            if candidates:
                selected.append(max(candidates, key=lambda i: float(reviews[i].get("confidence", 0))))
        remaining = sorted(
            (i for i, row in enumerate(reviews) if row.get("text") and i not in selected),
            key=lambda i: float(reviews[i].get("confidence", 0)),
            reverse=True,
        )
        selected.extend(remaining[:max(0, max_reviews - len(selected))])
        selected = selected[:max_reviews]

        # Word occlusion for each selected review, scored in batches and cached per text.
        for review_index in selected:
            reviews[review_index]["explanation"] = ENGINE.explain(reviews[review_index]["text"], reviews[review_index]["label"])

    @staticmethod
    def sentiment_model():
        if MODEL_STATE:
            return MODEL_STATE
        with MODEL_LOCK:
            if MODEL_STATE:
                return MODEL_STATE
            if not MODEL_DIR.is_dir() or not MODEL_LIBRARY.is_dir():
                raise FileNotFoundError("The final XLM-R model package or project inference library is missing.")
            if str(MODEL_LIBRARY) not in sys.path:
                sys.path.insert(0, str(MODEL_LIBRARY))
            import capstone_c_lib as lib
            import torch

            device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
            amp_dtype = torch.float16 if device.type == "cuda" else None
            model, tokenizer, objective, spec = lib.load_package(MODEL_DIR, device=str(device))
            batcher = lib.Batcher(tokenizer, spec["inference_contract"]["max_sequence_length"])
            MODEL_STATE.update({
                "lib": lib,
                "model": model,
                "objective": objective,
                "batcher": batcher,
                "device": device,
                "amp_dtype": amp_dtype,
                "classes": spec["inference_contract"]["class_order"],
            })
            return MODEL_STATE

    def do_GET(self) -> None:
        global LAST_GEOCODE_AT
        parsed = urlparse(self.path)
        params = parse_qs(parsed.query)

        if parsed.path == "/api/geocode":
            query = (params.get("q") or [""])[0].strip()
            if not query:
                self.send_json(400, {"message": "Enter an area or landmark to search."})
                return
            if not NOMINATIM_CONTACT:
                self.send_json(503, {"message": "Area search needs a configured geocoding service. Use Locate me or drop a pin for now."})
                return
            key = query.casefold()
            with GEOCODE_LOCK:
                cached = GEOCODE_CACHE.get(key)
                if cached:
                    self.send_json(200, cached)
                    return
                wait = 1.0 - (time.monotonic() - LAST_GEOCODE_AT)
                if wait > 0:
                    time.sleep(wait)
                LAST_GEOCODE_AT = time.monotonic()
            url = "https://nominatim.openstreetmap.org/search?" + urlencode({
                "q": query, "format": "jsonv2", "limit": 1, "countrycodes": "bd",
            })
            request = Request(url, headers={
                "User-Agent": f"KhaboKiPrototype/0.1 (contact: {NOMINATIM_CONTACT})",
                "Accept": "application/json",
            })
            try:
                with urlopen(request, timeout=12) as response:
                    found = json.loads(response.read().decode("utf-8"))
            except (URLError, TimeoutError, json.JSONDecodeError) as exc:
                self.send_json(502, {"message": f"The map search service could not be reached: {exc}"})
                return
            if not found:
                self.send_json(404, {"message": "No Bangladesh location matched that search. Try a nearby area or drop a pin."})
                return
            result = {"lat": found[0]["lat"], "lng": found[0]["lon"], "label": found[0]["display_name"]}
            with GEOCODE_LOCK:
                GEOCODE_CACHE[key] = result
            self.send_json(200, result)
            return

        if parsed.path == "/api/model-status":
            self.send_json(200, ENGINE.status())
            return

        if parsed.path in {"/api/restaurants/nearby", "/api/restaurant-reviews"} and not LIVE_PROVIDERS:
            self.send_json(200 if parsed.path.endswith("nearby") else 503, {
                "restaurants": [], "providers": {}, "source": "providers_disabled",
                "message": "Live provider listings are turned off on this server (RUCHI_LIVE_PROVIDERS=0). Use the Review Checker.",
            })
            return

        if parsed.path == "/api/restaurants/nearby":
            try:
                latitude = float((params.get("lat") or [""])[0])
                longitude = float((params.get("lng") or [""])[0])
            except (TypeError, ValueError):
                self.send_json(400, {"message": "A valid map location is required."})
                return
            restaurants = []
            providers = {}
            errors = []
            for provider, fetch in (
                ("Foodi", self.foodi_listings),
                ("foodpanda", self.foodpanda_listings),
            ):
                try:
                    rows, status = fetch(latitude, longitude)
                    restaurants.extend(rows)
                    providers[provider] = status
                except Exception as exc:
                    error = str(exc)
                    providers[provider] = {"status": "error", "message": error}
                    errors.append(f"{provider}: {error}")

            self.send_json(200, {
                "restaurants": restaurants,
                "providers": providers,
                "source": "live_provider_apis",
                "message": "; ".join(errors) if errors else "Results returned by the provider APIs for the selected map point.",
            })
            return

        if parsed.path == "/api/restaurant-reviews":
            provider = (params.get("provider") or [""])[0]
            if provider not in {"Foodi", "foodpanda"}:
                self.send_json(501, {"message": "Live reviews are available for Foodi and foodpanda."})
                return
            vendor_id = (params.get("id") or [""])[0]
            try:
                branch_id = int(vendor_id) if provider == "Foodi" else vendor_id
                if (provider == "Foodi" and branch_id <= 0) or (provider == "foodpanda" and not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", vendor_id)):
                    raise ValueError
            except (TypeError, ValueError):
                self.send_json(400, {"message": f"A valid {provider} restaurant ID is required."})
                return
            try:
                requested_limit = int((params.get("limit") or ["10"])[0])
                if requested_limit < 1:
                    raise ValueError
            except (TypeError, ValueError):
                self.send_json(400, {"message": "The recent review limit must be between 1 and 10."})
                return
            try:
                analyze = self.live_foodi_review_analysis if provider == "Foodi" else self.live_foodpanda_review_analysis
                result = analyze(branch_id, limit=min(requested_limit, 10))
                self.send_json(200, result)
            except Exception as exc:
                print(f"{provider} review lookup failed for restaurant {branch_id}: {type(exc).__name__}: {exc}")
                self.send_json(502, {"message": str(exc)[:400] or f"{provider} review lookup failed."})
            return

        super().do_GET()

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path != "/api/reviews/analyze":
            self.send_json(404, {"message": "No such API route."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length < 1 or length > 2_000_000:
            self.send_json(400, {"message": "Request must contain review text and stay below 2 MB."})
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self.send_json(400, {"message": "Request body must be valid UTF-8 JSON."})
            return
        reviews = payload.get("reviews") if isinstance(payload, dict) else None
        if not isinstance(reviews, list) or not 1 <= len(reviews) <= 100:
            self.send_json(400, {"message": "Provide between 1 and 100 review texts."})
            return
        texts = []
        for row in reviews:
            text = row.get("text") if isinstance(row, dict) else None
            if not isinstance(text, str) or not text.strip() or len(text) > 4000:
                self.send_json(400, {"message": "Each review needs 1–4000 characters of text."})
                return
            texts.append(text.strip())
        try:
            probs = ENGINE.predict(texts)
            classes = ENGINE.classes
            results = []
            for row, values in zip(reviews, probs):
                index = max(range(len(values)), key=values.__getitem__)
                product = row.get("product") if isinstance(row, dict) else ""
                stars = row.get("stars") if isinstance(row, dict) else None
                try:
                    stars = float(stars) if stars is not None and 1 <= float(stars) <= 5 else None
                except (TypeError, ValueError):
                    stars = None
                results.append({
                    "product": product.strip() if isinstance(product, str) else "",
                    "stars": stars,
                    "label": classes[index],
                    "confidence": values[index],
                    "probabilities": {label: value for label, value in zip(classes, values)},
                })
            if isinstance(payload, dict) and payload.get("explain") and len(texts) <= 30:
                for text, result in zip(texts, results):
                    result["explanation"] = ENGINE.explain(text, result["label"])
            self.send_json(200, {
                "model": "XLM-R final refit · nb61_final_refit",
                "class_order": classes,
                "results": results,
                "stored": False,
            })
        except Exception as exc:
            print(f"Review inference unavailable: {type(exc).__name__}")
            self.send_json(503, {
                "message": "The local XLM-R model could not be loaded. Check RUCHI_MODEL_DIR and the Python dependencies.",
            })


if __name__ == "__main__":
    port = int(os.environ.get("RUCHI_PORT", "4173"))
    ENGINE.start_background_load()
    print(f"KhaboKi prototype running at http://localhost:{port} (live providers: {'on' if LIVE_PROVIDERS else 'off'})")
    # Listen on both loopback addresses: browsers resolve "localhost" to ::1 first on Windows, and a server bound only
    # to 127.0.0.1 makes every request wait for that IPv6 attempt to fail (0.3-2 s per request).
    import socket
    from threading import Thread

    class IPv6Server(ThreadingHTTPServer):
        address_family = socket.AF_INET6

    servers = [ThreadingHTTPServer(("127.0.0.1", port), Handler)]
    try:
        servers.append(IPv6Server(("::1", port), Handler))
    except OSError as exc:
        print(f"IPv6 loopback unavailable ({exc}); use http://127.0.0.1:{port}")
    for extra in servers[1:]:
        Thread(target=extra.serve_forever, daemon=True).start()
    servers[0].serve_forever()
