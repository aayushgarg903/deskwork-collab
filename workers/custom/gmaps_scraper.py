#!/usr/bin/env python3
"""Collect visible public Google Maps listing data; no API key or login required.

This standalone worker does not authorize its own execution. A Deskwork caller
must approve the exact URL, destination and network/file actions beforehand.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

MAP_HOSTS = {
    "google.com", "www.google.com", "maps.google.com",
    "google.co.in", "www.google.co.in", "maps.google.co.in",
    "google.co.uk", "www.google.co.uk", "maps.google.co.uk",
    "maps.app.goo.gl", "goo.gl", "g.page", "share.google", "business.google.com",
}
PHOTO_HOST = re.compile(r"(?:lh[0-9]+|streetviewpixels-pa)\.googleusercontent\.com$")
PHOTO_PATH = re.compile(r"^/(?:p|gps-cs-s|gps-proxy)/")
SLUG = re.compile(r"[a-z0-9][a-z0-9_-]{0,79}$")
MAX_IMAGE_BYTES = 12 * 1024 * 1024


class CollectionError(Exception):
    """A failure that should be shown to the calling operator."""


def clean(value):
    return " ".join(str(value or "").split()) or None


def validate_url(value):
    try:
        parts = urlsplit(value)
        valid = (
            parts.scheme == "https" and parts.hostname in MAP_HOSTS
            and not parts.username and not parts.password
            and parts.port in (None, 443)
        )
    except ValueError:
        valid = False
    if not valid:
        raise CollectionError("Use an HTTPS Google Maps or Google Business listing URL.")
    if parts.hostname in {"google.com", "www.google.com", "google.co.in",
                         "www.google.co.in", "google.co.uk", "www.google.co.uk"}:
        if not (parts.path.startswith("/maps") or parts.path.startswith("/search")
                or parts.path.startswith("/local")):
            raise CollectionError("URL must point to a Maps or business listing.")
    if parts.hostname == "goo.gl" and not parts.path.startswith("/maps/"):
        raise CollectionError("Only Google Maps short links are accepted.")
    return value


def validate_destination(value):
    # Use a fresh, explicitly selected client directory; never trust page paths.
    raw = Path(value).expanduser().absolute()
    if raw.parent.name != "clients" or not SLUG.fullmatch(raw.name):
        raise CollectionError("Output must be clients/<slug> (lowercase letters, digits, _ or -).")
    if raw != raw.resolve() or raw.is_symlink() or raw.parent.is_symlink():
        raise CollectionError("Output cannot traverse a symlink or parent-directory alias.")
    if raw.parent.exists() and not raw.parent.is_dir():
        raise CollectionError("clients must be a directory.")
    if raw.exists() and not raw.is_dir():
        raise CollectionError("Output exists and is not a directory.")
    if (raw / "profile.json").exists() or (raw / "profile.json").is_symlink():
        raise CollectionError("profile.json already exists; select a fresh slug to avoid overwriting.")
    assets = raw / "assets"
    if assets.is_symlink() or (assets.exists() and not assets.is_dir()):
        raise CollectionError("assets must be a real directory.")
    if assets.exists() and any(assets.iterdir()):
        raise CollectionError("assets is not empty; select a fresh slug.")
    return raw


def base_profile(url, mode):
    return {
        "schema_version": 1,
        "is_sample": mode == "sample",
        "source": {"url": url, "resolved_url": None, "mode": mode,
                   "collected_at": datetime.now(timezone.utc).isoformat()},
        "business": {"name": None, "category": None, "address": None,
                     "phone": None, "hours": [], "rating": None, "review_count": None},
        "reviews": [],
        "photos": [],
        "warnings": [],
    }


def sample_profile(url):
    profile = base_profile(url, "sample")
    profile["business"].update(
        name="SAMPLE Dental Clinic (fictional)", category="Dental clinic",
        address="SAMPLE ADDRESS — not real", phone=None,
        hours=[{"day": "Monday", "hours": "09:00–17:00 (sample)"}],
        rating=4.5, review_count=1,
    )
    profile["reviews"] = [{"author": "Sample reviewer (fictional)", "rating": 5.0,
                           "date": None, "text": "Sample fixture only; never publish."}]
    profile["warnings"] = ["Synthetic test data. No network access or real photos. Never publish."]
    return profile


def first_text(soup, selectors):
    for selector in selectors:
        item = soup.select_one(selector)
        if item:
            value = clean(item.get_text(" ", strip=True))
            if value:
                return value
    return None


def labeled_value(soup, selectors, prefixes):
    for selector in selectors:
        item = soup.select_one(selector)
        if item:
            for candidate in (item.get("aria-label"), item.get_text(" ", strip=True)):
                value = clean(candidate)
                if value:
                    for prefix in prefixes:
                        if value.lower().startswith(prefix.lower()):
                            value = value[len(prefix):].strip()
                            break
                    if value:
                        return value
    return None


def parse_stars(value):
    match = re.search(r"(?<!\d)([0-5](?:[.,]\d+)?)\s*(?:out of 5\s*)?stars?\b",
                      value or "", re.I)
    if match:
        rating = float(match.group(1).replace(",", "."))
        return rating if 0 <= rating <= 5 else None
    return None


def get_hours(soup):
    hours = []
    day_pattern = re.compile(
        r"^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$", re.I)
    for row in soup.select("table tr"):
        cells = row.find_all(["td", "th"])
        if len(cells) >= 2:
            day = clean(cells[0].get_text(" ", strip=True))
            opening = clean(cells[1].get_text(" ", strip=True))
            if day and day_pattern.fullmatch(day) and opening:
                hours.append({"day": day, "hours": opening})
    if hours:
        return list({item["day"]: item for item in hours}.values())
    # Some listings expose weekly hours in an aria-label rather than a table.
    for item in soup.select("[aria-label]"):
        label = item.get("aria-label", "")
        if not re.search(r"Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday", label):
            continue
        matches = list(re.finditer(
            r"\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b", label, re.I))
        if len(matches) < 2:
            continue
        for index, match in enumerate(matches):
            end = matches[index + 1].start() if index + 1 < len(matches) else len(label)
            opening = label[match.end():end].strip(" ,;:.")
            if opening:
                hours.append({"day": match.group(1), "hours": opening})
        if hours:
            return hours
    return []


def parse_business(soup):
    main = soup.select_one('[role="main"]') or soup
    business = {
        "name": first_text(main, ["h1.DUwDvf", "h1"]),
        "category": first_text(main, ['button[jsaction*="category"]', 'button.DkEaL']),
        "address": labeled_value(main, ['[data-item-id="address"]', '[aria-label^="Address:"]'],
                                 ["Address:"]),
        "phone": labeled_value(main, ['[data-item-id^="phone:tel:"]', '[aria-label^="Phone:"]'],
                               ["Phone:"]),
        "hours": get_hours(main),
        "rating": None,
        "review_count": None,
    }
    # Prefer the listing header rating, not an individual reviewer star value.
    for item in main.select(".F7nice [aria-label], .F7nice[aria-label], "
                            'div[jsaction*="reviewChart"] [aria-label]'):
        if business["rating"] is None:
            business["rating"] = parse_stars(item.get("aria-label"))
        match = re.search(r"([\d,]+)\s+reviews?\b", item.get("aria-label", ""), re.I)
        if match and business["review_count"] is None:
            business["review_count"] = int(match.group(1).replace(",", ""))
    if business["rating"] is None:
        value = first_text(main, [".F7nice span[aria-hidden='true']"])
        if value and re.fullmatch(r"[0-5](?:[.,]\d+)?", value):
            score = float(value.replace(",", "."))
            if 0 <= score <= 5:
                business["rating"] = score
    if business["review_count"] is None:
        for item in main.select(".F7nice span"):
            match = re.fullmatch(r"\(([\d,]+)\)", item.get_text(strip=True))
            if match:
                business["review_count"] = int(match.group(1).replace(",", ""))
                break
    return business


def parse_reviews(soup, limit):
    if limit <= 0:
        return []
    result, seen = [], set()
    for card in soup.select("[data-review-id]"):
        review_id = card.get("data-review-id")
        if not review_id or review_id in seen:
            continue
        text = first_text(card, [".wiI7pd", "[data-expandable-section]", ".MyEned"])
        if not text:
            continue
        rating = next((s for item in card.select("[aria-label]")
                       if (s := parse_stars(item.get("aria-label"))) is not None), None)
        result.append({"author": first_text(card, [".d4r55"]), "rating": rating,
                       "date": first_text(card, [".rsqaWe"]), "text": text})
        seen.add(review_id)
        if len(result) >= limit:
            break
    return result


def photo_url(value):
    try:
        parts = urlsplit(value)
        return (parts.scheme == "https" and PHOTO_HOST.fullmatch(parts.hostname or "")
                and PHOTO_PATH.match(parts.path) and not parts.username
                and not parts.password and parts.port in (None, 443))
    except (TypeError, ValueError):
        return False


def photo_candidates(soup):
    # Business-photo paths only: exclude maps tiles, avatars and site chrome.
    main = soup.select_one('[role="main"]') or soup
    urls = []
    for img in main.select("img[src]"):
        if img.find_parent(attrs={"data-review-id": True}):
            continue
        urls.append(img["src"])
    for node in main.select('[style*="url("]'):
        if node.find_parent(attrs={"data-review-id": True}):
            continue
        urls.extend(re.findall(r"url\(\s*['\"]?(https://[^)'\"]+)['\"]?\s*\)", node["style"]))
    unique = {}
    for url in urls:
        if photo_url(url):
            key = urlsplit(url).path.split("=")[0]
            unique.setdefault(key, url)
    return list(unique.values())


def visible_click(page, selectors):
    for selector in selectors:
        locator = page.locator(selector).first
        try:
            if locator.is_visible(timeout=1000):
                locator.click(timeout=4000)
                return True
        except Exception:
            continue
    return False


def collect_live(url, review_limit, photo_limit):
    try:
        from bs4 import BeautifulSoup
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise CollectionError("Install playwright and beautifulsoup4; see README.md.") from exc
    profile = base_profile(url, "live")
    candidates = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        try:
            # Fresh anonymous context, no persisted logins or cookie import.
            context = browser.new_context(locale="en-US", accept_downloads=False)
            page = context.new_page()
            # Only allow approved Maps hosts in top-level navigations; no login,
            # external business website, or unrelated redirect.
            def guard(route):
                req = route.request
                if req.is_navigation_request() and req.frame == page.main_frame:
                    try:
                        validate_url(req.url)
                    except CollectionError:
                        route.abort()
                        return
                route.continue_()
            page.route("**/*", guard)
            page.goto(url, wait_until="domcontentloaded", timeout=45000)
            try:
                page.locator('[role="main"] h1, h1.DUwDvf').first.wait_for(timeout=20000)
            except Exception:
                raise CollectionError("Listing unavailable, consent/login challenge, or page layout changed. "
                                      "Open the direct listing manually; no challenge bypass is attempted.") from None
            validate_url(page.url)
            profile["source"]["resolved_url"] = page.url
            soup = BeautifulSoup(page.content(), "html.parser")
            business = parse_business(soup)
            if not business["name"] or not any(business[key] for key in ("address", "phone", "category")):
                raise CollectionError("No single business listing was identified. Use a direct place URL.")
            profile["business"] = business
            candidates = photo_candidates(soup)
            if not business["hours"]:
                if visible_click(page, ['button[data-item-id="oh"]',
                                        '[role="button"][data-item-id="oh"]',
                                        'button[aria-label*="hour" i]']):
                    page.wait_for_timeout(750)
                    business["hours"] = get_hours(BeautifulSoup(page.content(), "html.parser"))
            if photo_limit and len(candidates) < photo_limit:
                if visible_click(page, ['button[role="tab"]:has-text("Photos")',
                                        'button[aria-label*="photos" i]',
                                        'button[jsaction*="heroHeaderImage"]']):
                    page.wait_for_timeout(1200)
                    candidates += photo_candidates(BeautifulSoup(page.content(), "html.parser"))
                    # Reload the validated direct listing rather than risk navigating
                    # back to an unrelated page or leaving a photo overlay open.
                    page.goto(profile["source"]["resolved_url"], wait_until="domcontentloaded", timeout=45000)
                    page.locator('[role="main"] h1, h1.DUwDvf').first.wait_for(timeout=20000)
            if review_limit:
                if visible_click(page, ['button[role="tab"]:has-text("Reviews")',
                                        'button[jsaction*="reviewChart"]',
                                        'button[aria-label*="reviews" i]']):
                    page.wait_for_timeout(1000)
                    # Expand only currently displayed reviews, never paginate indefinitely.
                    for btn in page.locator('button[jsaction*="expandReview"]').all()[:review_limit]:
                        try:
                            if btn.is_visible():
                                btn.click(timeout=1500)
                        except Exception:
                            pass
                profile["reviews"] = parse_reviews(BeautifulSoup(page.content(), "html.parser"),
                                                   review_limit)
            for key in ("category", "address", "phone", "rating", "review_count", "hours"):
                if business[key] in (None, []):
                    profile["warnings"].append(f"Missing or unavailable listing field: {key}.")
            if review_limit and not profile["reviews"]:
                profile["warnings"].append("No visible review text collected; do not invent testimonials.")
            if photo_limit and not candidates:
                profile["warnings"].append("No eligible business photo URLs found.")
        finally:
            browser.close()
    # Preserve first-seen order (listing/gallery order), deduplicate sizes of same photo.
    unique = {}
    for candidate in candidates:
        if photo_url(candidate):
            unique.setdefault(urlsplit(candidate).path.split("=")[0], candidate)
    return profile, list(unique.values())[:max(photo_limit * 3, photo_limit)]


def image_extension(data):
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    return None


def download_photos(profile, candidates, assets, limit):
    if not limit or not candidates:
        return
    try:
        import requests
    except ImportError as exc:
        raise CollectionError("Install requests; see README.md.") from exc
    seen = set()
    with requests.Session() as session:
        session.trust_env = False
        for url in candidates:
            if len(profile["photos"]) >= limit:
                break
            if not photo_url(url):
                continue
            try:
                with session.get(url, stream=True, timeout=(8, 15), allow_redirects=False) as response:
                    if response.status_code != 200:
                        raise CollectionError(f"HTTP {response.status_code}")
                    if not response.headers.get("Content-Type", "").lower().startswith("image/"):
                        raise CollectionError("Non-image response")
                    content = bytearray()
                    for chunk in response.iter_content(65536):
                        content.extend(chunk)
                        if len(content) > MAX_IMAGE_BYTES:
                            raise CollectionError("Image exceeds size limit")
                extension = image_extension(content)
                if not extension:
                    raise CollectionError("Unrecognized image format")
                digest = hashlib.sha256(content).hexdigest()
                if digest in seen:
                    continue
                name = f"photo-{digest[:16]}{extension}"
                with (assets / name).open("xb") as file:
                    file.write(content)
                seen.add(digest)
                profile["photos"].append({"path": f"assets/{name}", "source_url": url,
                                           "sha256": digest, "reuse_permission": "unverified"})
            except (requests.RequestException, CollectionError, OSError) as exc:
                profile["warnings"].append(f"Photo download skipped: {type(exc).__name__}: {exc}")
    if len(profile["photos"]) < min(limit, len(candidates)):
        profile["warnings"].append("Some requested photos could not be downloaded.")


def write_profile(profile, output, candidates, photo_limit):
    # Re-check before any output writes (an existing profile is never overwritten).
    validate_destination(str(output))
    output.mkdir(parents=True, exist_ok=True)
    assets = output / "assets"
    assets.mkdir(exist_ok=True)
    download_photos(profile, candidates, assets, photo_limit)
    # x mode protects an existing profile even if a second process runs concurrently.
    with (output / "profile.json").open("x", encoding="utf-8", newline="\n") as file:
        json.dump(profile, file, ensure_ascii=False, indent=2, allow_nan=False)
        file.write("\n")


def bounded_integer(low, high):
    def parse(value):
        number = int(value)
        if not low <= number <= high:
            raise argparse.ArgumentTypeError(f"must be between {low} and {high}")
        return number
    return parse


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", help="HTTPS Google Maps/Business listing URL")
    parser.add_argument("output", help="Fresh clients/<slug> output directory")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--dry-run", action="store_true", help="Validate and print plan; no network or writes")
    modes.add_argument("--sample", action="store_true", help="Write explicitly fictional offline test fixture")
    parser.add_argument("--max-reviews", type=bounded_integer(0, 20), default=5)
    parser.add_argument("--max-photos", type=bounded_integer(0, 20), default=8)
    args = parser.parse_args(argv)
    try:
        url = validate_url(args.url)
        output = validate_destination(args.output)
        if args.dry_run:
            print(json.dumps({"status": "dry_run", "url": url, "output": str(output),
                              "planned_files": ["profile.json", "assets/"],
                              "max_reviews": args.max_reviews, "max_photos": args.max_photos,
                              "network": False, "files_written": False}, indent=2))
            return 0
        if args.sample:
            profile, candidates = sample_profile(url), []
        else:
            profile, candidates = collect_live(url, args.max_reviews, args.max_photos)
        if args.sample and args.max_reviews == 0:
            profile["reviews"] = []
        write_profile(profile, output, candidates, args.max_photos)
        print(json.dumps({"status": "sample" if args.sample else "completed",
                          "profile": str(output / "profile.json"),
                          "photos": len(profile["photos"]), "reviews": len(profile["reviews"]),
                          "warnings": profile["warnings"]}, ensure_ascii=False))
        return 0
    except Exception as exc:
        print(json.dumps({"status": "error", "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
