#!/usr/bin/env python3
"""Build an offline, review-only business website from a Deskwork profile.

No network requests, external services or deployments. A Deskwork caller must
obtain CEO approval for the exact inputs, writes and any execution beforehand.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import math
import os
import re
import stat
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

SLUG = re.compile(r"[a-z0-9][a-z0-9_-]{0,79}\Z")
RESERVED = re.compile(r"^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)", re.I)
REPARSE = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
MAX_PROFILE = 2 * 1024 * 1024
MAX_IMAGE = 12 * 1024 * 1024
MAX_PHOTOS = 8
MAX_REVIEWS = 5
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}
DAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")


class BuildError(Exception):
    """A readable CLI error."""


def inspect(path: Path):
    """lstat even dangling links; Windows reparse points include junctions."""
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & REPARSE:
        raise BuildError(f"Symlink or reparse point refused: {path}")
    return info


def safe_path(value: str | Path) -> Path:
    raw = Path(value).expanduser()
    if ".." in raw.parts or "\x00" in str(value):
        raise BuildError("Parent-directory traversal is not allowed.")
    if os.name == "nt" and (raw.drive.startswith("\\\\") or
                           (raw.drive and not raw.is_absolute())):
        raise BuildError("Use a local, absolute or workspace-relative path.")
    full = raw.absolute()
    current = Path(full.anchor)
    for part in full.parts[1:]:
        if ":" in part or (os.name != "nt" and "\\" in part):
            raise BuildError("Unsupported path component.")
        current = current / part
        info = inspect(current)
        if info is not None and current != full and not stat.S_ISDIR(info.st_mode):
            raise BuildError(f"Path ancestor is not a directory: {current}")
    # Never resolve through an alias; comparison complements lstat on Windows.
    if full.resolve(strict=False) != full:
        raise BuildError("Path aliases are not allowed.")
    return full


def regular(path: Path, *, required=True):
    path = safe_path(path)
    info = inspect(path)
    if info is None:
        if required:
            raise BuildError(f"File not found: {path}")
        return None
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise BuildError(f"Non-regular or hard-linked file refused: {path}")
    return info


def directory(path: Path, *, required=False):
    path = safe_path(path)
    info = inspect(path)
    if info is None:
        if required:
            raise BuildError(f"Directory not found: {path}")
    elif not stat.S_ISDIR(info.st_mode):
        raise BuildError(f"Expected a directory: {path}")
    return path


def read_bounded(path: Path, maximum: int) -> bytes:
    before = regular(path)
    if before.st_size > maximum:
        raise BuildError(f"File exceeds size limit: {path.name}")
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0))
    with os.fdopen(fd, "rb") as stream:
        after = os.fstat(stream.fileno())
        if (after.st_dev, after.st_ino) != (before.st_dev, before.st_ino) or after.st_nlink != 1:
            raise BuildError(f"File changed during validation: {path.name}")
        data = stream.read(maximum + 1)
    if len(data) > maximum:
        raise BuildError(f"File exceeds size limit: {path.name}")
    return data


def clean(value, maximum=300) -> str:
    if not isinstance(value, str):
        return ""
    value = " ".join(value.split())
    return value[:maximum]


def esc(value) -> str:
    return html.escape(str(value), quote=True)


def sample_profile():
    return {
        "schema_version": 1, "is_sample": True,
        "source": {"mode": "sample"},
        "business": {
            "name": "Fern Dental Studio — fictional demo",
            "category": "Dental clinic", "address": "Sample address (not a real location)",
            "phone": None, "rating": 4.5, "review_count": 2,
            "hours": [{"day": day, "hours": "9:00 AM – 5:00 PM"}
                      for day in DAYS[:5]] + [{"day": "Saturday", "hours": "Closed"},
                                               {"day": "Sunday", "hours": "Closed"}],
        },
        "reviews": [
            {"author": "Fictional sample reviewer", "rating": 5,
             "date": None, "text": "Sample review for layout testing only. Never publish."},
            {"author": "Fictional sample reviewer", "rating": 4,
             "date": None, "text": "Demonstration content, not a real patient experience."},
        ],
        "photos": [], "warnings": ["Fictional demonstration. No real clinic, patients or photos."],
    }


def load_profile(profile: Path | None, sample: bool, profile_bytes=None):
    if profile is None:
        if not sample:
            raise BuildError("--profile is required unless --sample is selected.")
        return sample_profile()
    try:
        raw = profile_bytes if profile_bytes is not None else read_bounded(profile, MAX_PROFILE)
        data = json.loads(raw.decode("utf-8-sig"))
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise BuildError("Invalid UTF-8 profile JSON.") from exc
    if not isinstance(data, dict) or not isinstance(data.get("business"), dict):
        raise BuildError("Profile must contain a business object.")
    if data.get("schema_version", 1) != 1 or not isinstance(data.get("is_sample", False), bool):
        raise BuildError("Unsupported profile schema or sample flag.")
    if bool(data.get("is_sample")) != sample:
        raise BuildError("Use --sample only with fictional sample profiles; never mix real and demo data.")
    if not clean(data["business"].get("name"), 160):
        raise BuildError("Profile business.name is required.")
    for key in ("reviews", "photos"):
        if key in data and not isinstance(data[key], list):
            raise BuildError(f"Profile {key} must be an array.")
    return data


def phone_link(value):
    if not isinstance(value, str):
        return "", ""
    number = clean(value, 64)
    # Do not turn arbitrary text or URI schemes into links.
    if not re.fullmatch(r"\+?[0-9 ()-]{7,40}", number):
        return number, ""
    digits = re.sub(r"\D", "", number)
    if not 7 <= len(digits) <= 15:
        return number, ""
    return number, ("+" if number.startswith("+") else "") + digits


def numeric_rating(value):
    if isinstance(value, (float, int)) and not isinstance(value, bool) and 0 <= value <= 5 and math.isfinite(value):
        return f"{value:g}"
    return ""


def image_kind(data: bytes):
    if data.startswith(b"\xff\xd8\xff") and data.endswith(b"\xff\xd9"):
        return ".jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n") and len(data) >= 24 and data[12:16] == b"IHDR":
        return ".png"
    if len(data) >= 16 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    return ""


def collect_images(client: Path, data: dict, sample: bool, warnings: list):
    if sample:
        return []
    source = directory(client / "assets")
    entries = {}
    if source.exists():
        for file in sorted(source.iterdir(), key=lambda p: p.name.casefold()):
            info = inspect(file)
            if info and stat.S_ISREG(info.st_mode) and file.suffix.lower() in IMAGE_SUFFIXES:
                regular(file)
                entries[file.name] = file
    metadata = {}
    for photo in data.get("photos", []):
        if not isinstance(photo, dict) or not isinstance(photo.get("path"), str):
            continue
        rel = photo["path"]
        if not re.fullmatch(r"assets/[^/\\:]+", rel) or rel.split("/")[-1] in (".", ".."):
            raise BuildError("Profile photo paths must be direct files inside assets/.")
        metadata[rel.split("/")[-1]] = photo
    files = list(dict.fromkeys([name for name in metadata if name in entries] + list(entries)))
    seen, images = set(), []
    for name in files:
        if len(images) == MAX_PHOTOS:
            warnings.append(f"Only the first {MAX_PHOTOS} eligible local images are included.")
            break
        content = read_bounded(entries[name], MAX_IMAGE)
        kind = image_kind(content)
        suffix = entries[name].suffix.lower()
        if not kind or (suffix == ".jpeg" and kind != ".jpg") or (suffix != ".jpeg" and suffix != kind):
            warnings.append(f"Skipped invalid or unsupported image: {name}")
            continue
        digest = hashlib.sha256(content).hexdigest()
        declared = metadata.get(name, {}).get("sha256")
        if declared is not None and declared != digest:
            warnings.append(f"Skipped photo with mismatched profile hash: {name}")
            continue
        if digest in seen:
            continue
        seen.add(digest)
        images.append({"path": f"assets/photo-{digest[:24]}{kind}", "content": content,
                       "approved": metadata.get(name, {}).get("reuse_permission") in ("approved", "verified")})
    if not images:
        warnings.append("No usable local photos; the layout omits photography rather than inventing it.")
    if any(not img["approved"] for img in images):
        warnings.append("Some photos have unverified reuse rights; review before any publication.")
    return images


def validate_skill(value: str | None):
    if value is None:
        return
    skill = safe_path(value)
    if skill.name != "site_builder_skill.md" or skill.parent.name != "custom" or skill.parent.parent.name != "workers":
        raise BuildError("--skill must point to workers/custom/site_builder_skill.md.")
    try:
        text = read_bounded(skill, 128 * 1024).decode("utf-8")
    except UnicodeError as exc:
        raise BuildError("Skill must be UTF-8 text.") from exc
    if "Require CEO Approval" not in text:
        raise BuildError("Skill is missing its deployment approval rule.")
    # The deterministic template implements this playbook; supplied text is never
    # executed or embedded as instructions, HTML, CSS or script.


def make_site(data: dict, images: list, warnings: list):
    b = data["business"]
    name = clean(b.get("name"), 160)
    category = clean(b.get("category"), 100)
    address = clean(b.get("address"), 300)
    phone, tel = phone_link(b.get("phone"))
    sample = bool(data.get("is_sample"))
    if sample:
        tel = ""
    rating = numeric_rating(b.get("rating"))
    count = b.get("review_count")
    count_text = f"{count:,} reviews" if isinstance(count, int) and not isinstance(count, bool) and 0 <= count <= 1000000000 else ""
    hours = []
    if isinstance(b.get("hours"), list):
        for row in b["hours"]:
            if not isinstance(row, dict):
                continue
            day, opening = clean(row.get("day"), 20), clean(row.get("hours"), 160)
            if day in DAYS and opening and day not in {x[0] for x in hours}:
                hours.append((day, opening))
        hours.sort(key=lambda x: DAYS.index(x[0]))
    reviews = []
    for row in data.get("reviews", []):
        if len(reviews) >= MAX_REVIEWS:
            break
        if not isinstance(row, dict):
            continue
        text = clean(row.get("text"), 900)
        if text:
            reviews.append((text, clean(row.get("author"), 120), clean(row.get("date"), 100),
                            numeric_rating(row.get("rating"))))
    if reviews and not sample:
        warnings.append("Reviews are displayed only for local content review. Confirm accuracy, privacy and permission before publication.")
    if not hours:
        warnings.append("Opening hours unavailable; no hours have been invented.")
    if not tel and not sample:
        warnings.append("No callable verified-format phone number; call link omitted.")
    if not address:
        warnings.append("Address unavailable; no map or directions link has been invented.")

    # User-facing links are constructed from validated data, never arbitrary HTML.
    # Directions are explicit user navigation only; no maps are loaded automatically.
    directions = ""
    if address and not sample:
        source = data.get("source")
        url = source.get("resolved_url") or source.get("url") if isinstance(source, dict) else None
        if isinstance(url, str) and len(url) <= 2048:
            try:
                parsed = urlsplit(url)
                allowed = {"www.google.com", "google.com", "maps.google.com",
                           "www.google.co.in", "google.co.in", "maps.google.co.in",
                           "www.google.co.uk", "google.co.uk", "maps.google.co.uk",
                           "maps.app.goo.gl", "g.page", "share.google", "goo.gl"}
                safe = (parsed.scheme == "https" and parsed.hostname in allowed and
                        not parsed.username and not parsed.password and parsed.port in (None, 443)
                        and not any(ord(char) < 32 for char in url))
                if safe and parsed.hostname in {"www.google.com", "google.com",
                                                "www.google.co.in", "google.co.in",
                                                "www.google.co.uk", "google.co.uk"}:
                    safe = parsed.path.startswith(("/maps", "/search", "/local"))
                if safe and parsed.hostname == "goo.gl":
                    safe = parsed.path.startswith("/maps/")
                if safe:
                    directions = f'<a class="secondary" href="{esc(url)}" target="_blank" rel="noopener noreferrer">Get directions <span aria-hidden="true">↗</span></a>'
            except ValueError:
                pass
    call = f'<a class="button" href="tel:{esc(tel)}">Call {esc(phone)}</a>' if tel else ""
    primary = call or ('<a class="button" href="#visit">Visit information</a>' if address or hours or phone else "")
    visit_details = bool(hours or address or phone)
    nav_items = []
    if len(images) > 1:
        nav_items.append(("gallery", "Photos"))
    if reviews:
        nav_items.append(("reviews", "Reviews"))
    if visit_details:
        nav_items.append(("visit", "Visit"))
    nav = "".join(f'<a href="#{key}">{label}</a>' for key, label in nav_items)
    nav_html = ('<button class="menu-toggle" type="button" aria-expanded="false" aria-controls="nav-links">Menu</button>'
                f'<nav id="nav-links" aria-label="Main navigation">{nav}</nav>') if nav else ""
    required_review = "Fictional sample · never publish" if sample else "Local preview · content and asset rights require review"
    category_html = f'<p class="eyebrow">{esc(category)}</p>' if category else ""
    rating_html = ""
    if rating:
        rating_html = f'<p class="rating"><span aria-hidden="true">★</span> <strong>{esc(rating)}/5</strong>'
        if count_text:
            rating_html += f' <span class="muted">· {esc(count_text)}</span>'
        rating_html += '</p>'
    elif count_text:
        rating_html = f'<p class="muted">{esc(count_text)}</p>'
    if images:
        hero_visual = (f'<figure class="hero-photo"><img src="{esc(images[0]["path"])}" alt="{esc(name)} business photo from local assets" '
                       'width="960" height="720" fetchpriority="high"></figure>')
    else:
        hero_visual = ""
        if visit_details:
            info = f'<p class="eyebrow">Location</p><p>{esc(address)}</p>' if address else ""
            if hours:
                info += '<p class="eyebrow">Opening hours</p><p>' + esc(hours[0][0]) + ' · ' + esc(hours[0][1]) + '</p>'
            if phone:
                info += f'<p class="eyebrow">Phone</p><p>{esc(phone)}</p>'
            hero_visual = f'<aside class="hero-details" aria-label="Business details">{info}</aside>'
    gallery = ""
    if len(images) > 1:
        cards = "".join(f'<figure><img src="{esc(img["path"])}" alt="{esc(name)} business photo {i}" '
                        'width="720" height="540" loading="lazy"></figure>'
                        for i, img in enumerate(images[1:], 2))
        gallery = f'<section id="gallery" class="section"><h2>Photos</h2><div class="gallery">{cards}</div></section>'
    reviews_html = ""
    if reviews:
        cards = []
        for text, author, date, stars in reviews:
            meta = " · ".join(esc(x) for x in (author, date) if x)
            stars_html = f'<p class="score"><span aria-hidden="true">★</span> {esc(stars)}/5</p>' if stars else ""
            cards.append(f'<article class="review">{stars_html}<blockquote>“{esc(text)}”</blockquote>'
                         + (f'<p class="review-meta">{meta}</p>' if meta else "") + '</article>')
        reviews_html = (f'<section id="reviews" class="section"><div class="section-heading"><h2>Reviews</h2>{rating_html}</div>'
                        '<p class="muted">Selected excerpts from the supplied profile, in listing order.</p>'
                        f'<div class="reviews">{"".join(cards)}</div></section>')
    visit = ""
    if visit_details:
        hours_html = ""
        if hours:
            rows = "".join(f'<div><dt>{esc(day)}</dt><dd>{esc(opening)}</dd></div>' for day, opening in hours)
            hours_html = f'<div><h3>Opening hours</h3><dl class="hours">{rows}</dl></div>'
        contact_html = '<div><h3>Contact</h3>'
        if address:
            contact_html += f'<address>{esc(address)}</address>'
        if phone:
            contact_html += f'<p>{esc(phone)}</p>'
        contact_html += f'<div class="actions">{call}{directions}</div></div>'
        visit = f'<section id="visit" class="section visit"><h2>Plan your visit</h2><div class="visit-grid">{contact_html}{hours_html}</div></section>'
    markup = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>{esc(name)} | Local preview</title>
<link rel="stylesheet" href="styles.css">
<script src="script.js" defer></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<div class="preview" role="note">{esc(required_review)}</div>
<header class="header"><div class="container header-inner"><a class="brand" href="#main">{esc(name)}</a>{nav_html}</div></header>
<main id="main" class="container">
<section class="hero{' hero-single' if not hero_visual else ''}"><div class="hero-copy">{category_html}<h1>{esc(name)}</h1>
{f'<p class="lead">{esc(address)}</p>' if address else ''}{rating_html}<div class="actions">{primary}{directions if tel else ''}</div></div>{hero_visual}</section>
{gallery}{reviews_html}{visit}
</main>
<footer><div class="container footer-inner"><strong>{esc(name)}</strong><span>{esc(required_review)}</span></div></footer>
</body>
</html>
"""
    return markup.encode("utf-8")


CSS = """/* Warm paper, forest ink, one accent; all local system fonts. */
:root{color-scheme:light;--paper:#f7f6f0;--surface:#fff;--ink:#182b22;--muted:#4c5d53;--accent:#285b43;--line:#d4dbd1;--radius:10px}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.65 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;overflow-wrap:anywhere}
a{color:inherit;text-decoration:none}a:focus-visible,button:focus-visible{outline:3px solid #966417;outline-offset:4px}h1,h2,h3,p,figure,blockquote,dl,dd{margin:0}h1,h2{font-family:Georgia,"Times New Roman",serif;font-weight:500;line-height:1.12;letter-spacing:-.035em}h1{font-size:clamp(2.65rem,6vw,5.2rem);max-width:15ch}h2{font-size:clamp(2rem,4vw,3rem)}h3{font-size:1.08rem;margin-bottom:1rem}
.container{width:min(100% - 48px,1160px);margin-inline:auto}.preview{text-align:center;background:#e5ebe2;padding:.45rem 1rem;font-size:.8rem;color:#223d2e}
.header{border-bottom:1px solid var(--line)}.header-inner{min-height:76px;display:flex;align-items:center;justify-content:space-between;gap:1.5rem}.brand{font-weight:700;line-height:1.25;max-width:25ch}.header nav{display:flex;align-items:center;gap:clamp(.8rem,3vw,2rem);flex-wrap:wrap}.header nav a{min-height:44px;display:inline-flex;align-items:center;color:var(--muted)}.header nav a:hover{text-decoration:underline}.menu-toggle{display:none;color:var(--ink);font:inherit;border:1px solid var(--line);background:var(--surface);padding:.6rem 1rem;border-radius:5px;min-height:44px}
.hero{display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:clamp(2rem,6vw,5rem);padding:clamp(3.6rem,8vw,7.5rem) 0;border-bottom:1px solid var(--line)}.hero-single{grid-template-columns:1fr}.hero-copy,.hero-details{display:grid;gap:1.1rem;min-width:0}.eyebrow{font-size:.78rem;text-transform:uppercase;letter-spacing:.12em;font-weight:700;color:var(--accent)}.lead{font-size:1.15rem;color:var(--muted);max-width:40ch}.rating{display:flex;align-items:center;gap:.4rem;flex-wrap:wrap}.rating span:first-child,.score{color:#80561a}.muted,.review-meta{color:var(--muted);font-size:.92rem}
.actions{display:flex;gap:.75rem;align-items:center;flex-wrap:wrap;margin-top:.5rem}.button,.secondary{display:inline-flex;align-items:center;justify-content:center;min-height:48px;max-width:100%;padding:.65rem 1.1rem;border:1px solid var(--accent);font-weight:650;border-radius:5px;line-height:1.3;text-align:center}.button{background:var(--accent);color:#fff}.button:hover{background:#1d4935}.secondary{color:var(--accent);gap:.4rem}.secondary:hover{background:#e7eee4}
.hero-photo,.gallery figure{overflow:hidden;border-radius:var(--radius);background:#e1e6dc}.hero-photo img,.gallery img{display:block;width:100%;height:auto;aspect-ratio:4/3;object-fit:cover}.hero-details{background:#e5ebe2;padding:clamp(1.5rem,4vw,3rem);border-left:4px solid var(--accent)}.hero-details .eyebrow:not(:first-child){margin-top:.6rem}
.section{padding:clamp(3rem,7vw,6rem) 0;border-bottom:1px solid var(--line)}.section>h2,.section-heading{margin-bottom:1.5rem}.section-heading{display:flex;justify-content:space-between;gap:1rem;align-items:baseline;flex-wrap:wrap}.gallery{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1rem}.reviews{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem;margin-top:1.5rem}.review{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:clamp(1.25rem,3vw,2rem);display:grid;gap:.9rem;align-content:start}.review blockquote{font-size:1.06rem}.score{font-weight:700;font-size:.92rem}
.visit-grid{display:grid;grid-template-columns:1fr 1fr;gap:clamp(2rem,7vw,6rem)}address{font-style:normal;max-width:40ch}.hours{display:grid;gap:0}.hours>div{display:flex;justify-content:space-between;gap:1rem;padding:.65rem 0;border-bottom:1px solid var(--line)}.hours dd{text-align:right;color:var(--muted)}footer{padding:2rem 0}.footer-inner{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;flex-wrap:wrap}.footer-inner span{color:var(--muted);font-size:.85rem}.skip{position:absolute;left:1rem;top:-200px;padding:.6rem 1rem;background:var(--surface);z-index:2}.skip:focus{top:1rem}
@media(max-width:760px){.container{width:min(100% - 36px,1160px)}.header-inner{flex-wrap:wrap;padding:.7rem 0;gap:.5rem}.hero,.visit-grid{grid-template-columns:1fr}.gallery{grid-template-columns:repeat(2,minmax(0,1fr))}.reviews{grid-template-columns:1fr}.hero-photo{max-width:100%}.header nav{width:100%}.js .menu-toggle{display:inline-block}.js .header nav:not(.open){display:none}.js .header nav.open{display:flex}.hero{padding-top:2.6rem}.brand{max-width:70%}}
@media(max-width:390px){.container{width:calc(100% - 32px)}.gallery{grid-template-columns:1fr}.actions>*{width:100%}.hours>div{gap:.5rem}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
""".encode("utf-8")

JS = """// Progressive enhancement; all navigation works without JavaScript.
document.documentElement.classList.add("js");
const button = document.querySelector(".menu-toggle");
const nav = document.getElementById("nav-links");
if (button && nav) {
  const setOpen = open => {
    nav.classList.toggle("open", open);
    button.setAttribute("aria-expanded", String(open));
  };
  button.addEventListener("click", () => setOpen(button.getAttribute("aria-expanded") !== "true"));
  nav.addEventListener("click", event => {
    if (event.target.closest("a")) setOpen(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && button.getAttribute("aria-expanded") === "true") {
      setOpen(false);
      button.focus();
    }
  });
}
""".encode("utf-8")


def validate_output(value):
    out = safe_path(value)
    if out.name != "site" or out.parent.parent.name != "clients" or not SLUG.fullmatch(out.parent.name) or RESERVED.fullmatch(out.parent.name):
        raise BuildError("Output must be clients/<slug>/site with a safe lowercase slug.")
    directory(out)
    return out


def preflight(out: Path, files: dict, force: bool):
    directory(out)
    if out.exists():
        # A local preview server must not expose alias targets elsewhere.
        for root, dirs, names in os.walk(out, followlinks=False):
            for name in dirs + names:
                inspect(Path(root) / name)
    for rel in files:
        target = safe_path(out / rel)
        directory(target.parent)
        if regular(target, required=False) and not force:
            raise BuildError(f"Output already exists: {rel}. Use --force only after approval.")


def write_files(out: Path, files: dict, force: bool):
    preflight(out, files, force)
    for rel, content in files.items():
        target = safe_path(out / rel)
        target.parent.mkdir(parents=True, exist_ok=True)
        directory(target.parent, required=True)
        existing = regular(target, required=False)
        if existing and not force:
            raise BuildError(f"Output already exists: {rel}")
        if not force:
            with target.open("xb") as stream:
                stream.write(content)
        else:
            # Atomic per-file replacement; never truncates an existing hard link.
            fd, temporary = tempfile.mkstemp(prefix=".deskwork-", dir=target.parent)
            try:
                with os.fdopen(fd, "wb") as stream:
                    stream.write(content)
                directory(target.parent, required=True)
                regular(target, required=False)
                os.replace(temporary, target)
            finally:
                if os.path.exists(temporary):
                    os.unlink(temporary)


def main(argv=None, *, bundle=False, profile_bytes=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", help="clients/<slug>/profile.json")
    parser.add_argument("--out", required=True, help="clients/<slug>/site")
    parser.add_argument("--skill", help="Optional local workers/custom/site_builder_skill.md")
    parser.add_argument("--dry-run", action="store_true", help="Validate and report all planned files without writing")
    parser.add_argument("--sample", action="store_true", help="Use fictional demo data; no remote content")
    parser.add_argument("--force", action="store_true", help="Explicitly replace existing generated files only")
    args = parser.parse_args(argv)
    try:
        if bundle:
            # Paths are broker identifiers. Never stat the host or read a profile from disk.
            out = Path(args.out)
            if (not re.fullmatch(r"clients/[a-z0-9][a-z0-9_-]{0,62}/site", args.out)
                    or RESERVED.fullmatch(out.parent.name) or args.force or args.dry_run or args.skill):
                raise BuildError("Invalid broker output or options.")
            if args.sample:
                if args.profile is not None or profile_bytes is not None:
                    raise BuildError("Sample builds cannot include a profile.")
            elif args.profile != f"clients/{out.parent.name}/profile.json" or profile_bytes is None:
                raise BuildError("Expected an approved profile for this client.")
            profile = Path(args.profile) if args.profile else None
        else:
            out = validate_output(args.out)
            profile = safe_path(args.profile) if args.profile else None
        if profile is not None and profile != out.parent / "profile.json":
            raise BuildError("Profile must be profile.json in the same client directory as the site.")
        validate_skill(args.skill)
        data = load_profile(profile, args.sample, profile_bytes)
        warnings = [clean(item, 300) for item in data.get("warnings", [])[:20] if isinstance(item, str)] if isinstance(data.get("warnings"), list) else []
        images = [] if bundle else collect_images(out.parent, data, args.sample, warnings)
        files = {"index.html": make_site(data, images, warnings), "styles.css": CSS, "script.js": JS}
        files.update({img["path"]: img["content"] for img in images})
        if bundle:
            # No host paths are mounted. The broker publishes only verified text files.
            print(json.dumps({name: body.decode("utf-8") for name, body in files.items()}))
            return 0
        preflight(out, files, args.force)
        if not args.dry_run:
            write_files(out, files, args.force)
        print(json.dumps({"status": "dry_run" if args.dry_run else "completed",
                          "sample": args.sample, "output": str(out), "files": list(files),
                          "files_written": not args.dry_run, "network": False,
                          "deployment": "Require CEO Approval", "warnings": warnings},
                         ensure_ascii=False, indent=2))
        return 0
    except (BuildError, OSError, ValueError) as exc:
        print(json.dumps({"status": "error", "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
