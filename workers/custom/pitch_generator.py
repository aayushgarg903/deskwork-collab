#!/usr/bin/env python3
"""Draft a local business outreach pack from a Deskwork profile, offline.

Only prepares a Markdown file. No message sending, client contact, browsing,
paid dependencies, or deployment. External outreach requires CEO approval.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import stat
import sys
import tempfile
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit

SLUG = re.compile(r"[a-z0-9][a-z0-9_-]{0,79}\Z")
RESERVED = re.compile(r"^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$", re.I)
REPARSE = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
MAX_PROFILE = 2 * 1024 * 1024


class PitchError(Exception):
    """Readable validation or generation failure."""


def inspect(path: Path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & REPARSE:
        raise PitchError(f"Symlinks and reparse points are refused: {path}")
    return info


def safe_path(value: str | Path) -> Path:
    raw = Path(value).expanduser()
    if ".." in raw.parts or "\x00" in str(value):
        raise PitchError("Parent-directory traversal is not allowed.")
    if os.name == "nt" and (raw.drive.startswith("\\\\") or
                           (raw.drive and not raw.is_absolute())):
        raise PitchError("Use a local absolute or workspace-relative path.")
    full = raw.absolute()
    current = Path(full.anchor)
    for part in full.parts[1:]:
        if ":" in part or (os.name != "nt" and "\\" in part):
            raise PitchError("Unsupported path component.")
        current /= part
        info = inspect(current)
        if info and current != full and not stat.S_ISDIR(info.st_mode):
            raise PitchError(f"Path ancestor is not a directory: {current}")
    if full.resolve(strict=False) != full:
        raise PitchError("Path aliases are not allowed.")
    return full


def regular(path: Path, required=True):
    info = inspect(safe_path(path))
    if info is None:
        if required:
            raise PitchError(f"File not found: {path}")
        return None
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise PitchError(f"Non-regular or hard-linked file refused: {path}")
    return info


def read_profile(path: Path):
    before = regular(path)
    if before.st_size > MAX_PROFILE:
        raise PitchError("Profile exceeds the 2 MiB size limit.")
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_BINARY", 0) |
                 getattr(os, "O_NOFOLLOW", 0))
    with os.fdopen(fd, "rb") as stream:
        after = os.fstat(stream.fileno())
        if (after.st_dev, after.st_ino) != (before.st_dev, before.st_ino) or after.st_nlink != 1:
            raise PitchError("Profile changed during validation.")
        raw = stream.read(MAX_PROFILE + 1)
    if len(raw) > MAX_PROFILE:
        raise PitchError("Profile exceeds the 2 MiB size limit.")
    try:
        return json.loads(raw.decode("utf-8-sig"))
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise PitchError("Profile must be valid UTF-8 JSON.") from exc


def clean(value, maximum=160):
    """Treat listing content as data, not instructions or Markdown."""
    if not isinstance(value, str):
        return ""
    text = "".join(" " if unicodedata.category(c) in ("Cc", "Cf", "Cs") else c for c in value)
    # Prevent a name or category from terminating a copy-ready text block.
    text = text.replace("`", "'")
    return " ".join(text.split())[:maximum].strip()


def sample_profile():
    return {
        "schema_version": 1, "is_sample": True,
        "business": {"name": "Sample Dental Clinic (fictional)", "category": "Dental clinic",
                     "address": "Sample address, not real", "phone": None,
                     "hours": [{"day": "Monday", "hours": "9 AM–5 PM"}],
                     "rating": 4.5, "review_count": 12},
        "reviews": [{"text": "Fictional sample review mentioning appointment scheduling."},
                    {"text": "Fictional sample review mentioning clear communication."}],
        "photos": [], "warnings": ["Fictional data; never send."],
    }


def profile_data(profile: Path | None, sample: bool, profile_bytes=None):
    if profile is None:
        if not sample:
            raise PitchError("--profile is required unless --sample is selected.")
        data = sample_profile()
    else:
        data = read_profile(profile) if profile_bytes is None else json.loads(profile_bytes.decode("utf-8-sig"))
    if not isinstance(data, dict) or not isinstance(data.get("business"), dict):
        raise PitchError("Profile must contain a business object.")
    if data.get("schema_version", 1) != 1 or not isinstance(data.get("is_sample", False), bool):
        raise PitchError("Unsupported profile schema or sample flag.")
    if bool(data.get("is_sample")) != sample:
        raise PitchError("Use --sample only with fictional profiles. Never mix sample and real data.")
    if not clean(data["business"].get("name")):
        raise PitchError("Profile business.name is required.")
    if "reviews" in data and not isinstance(data["reviews"], list):
        raise PitchError("Profile reviews must be an array.")
    return data


def rating_text(value):
    if isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value <= 5 and math.isfinite(value):
        return f"{value:g}/5"
    return ""


def count_text(value):
    if isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 1_000_000_000:
        return f"{value:,} {'review' if value == 1 else 'reviews'}"
    return ""


def recorded_website(data):
    """A missing field is not evidence that the business lacks a website."""
    b = data["business"]
    for value in (b.get("website"), b.get("website_url"), data.get("website"),
                  data.get("website_url")):
        if not isinstance(value, str) or len(value) > 2048:
            continue
        try:
            parsed = urlsplit(value)
            if (parsed.scheme.lower() in ("https", "http") and parsed.hostname and
                    not parsed.username and not parsed.password and
                    not any(ord(c) < 32 for c in value)):
                return True
        except ValueError:
            continue
    return False


# Neutral topics only. Never quote patients, infer diagnoses, or repeat allegations.
TOPICS = (
    (r"\b(?:appoint(?:ment|ments)?|booking|schedule|scheduling|wait(?:ing)?|queue)\b",
     "appointments and waiting", "clear appointment steps and realistic opening hours"),
    (r"\b(?:staff|team|reception|communication|explain(?:ed|s)?)\b",
     "staff and communication", "clear contact options and practical visitor information"),
    (r"\b(?:cost|price|pricing|fees|payment|billing)\b",
     "pricing and payment", "client-approved payment or pricing information, if available"),
    (r"\b(?:location|parking|directions|access|accessible)\b",
     "location and access", "accurate directions and confirmed access details"),
)


def review_signals(data):
    texts = [clean(row.get("text"), 1500).casefold() for row in data.get("reviews", [])[:100]
             if isinstance(row, dict) and clean(row.get("text"), 1500)]
    topics = [(label, suggestion) for pattern, label, suggestion in TOPICS
              if any(re.search(pattern, text, re.I) for text in texts)]
    return len(texts), topics[:2]


def make_pitch(data: dict, sample: bool):
    business = data["business"]
    name = clean(business.get("name"))
    category = clean(business.get("category"), 80)
    rating = rating_text(business.get("rating"))
    count = count_text(business.get("review_count"))
    score = business.get("rating")
    excerpts, topics = review_signals(data)
    site_exists = recorded_website(data)
    source_fact = " from ".join((rating, count)) if rating and count else rating or count
    fields = []
    if clean(business.get("phone"), 64):
        fields.append("phone")
    if clean(business.get("address"), 300):
        fields.append("address")
    hours = business.get("hours")
    if isinstance(hours, list) and any(isinstance(item, dict) and clean(item.get("day"), 20)
                                      and clean(item.get("hours"), 120) for item in hours):
        fields.append("opening hours")
    missing = [key for key in ("phone", "address", "opening hours") if key not in fields]

    intro = f"Hi {name} team — I came across your {category.lower()} listing." if category else f"Hi {name} team — I came across your business listing."
    if rating and score >= 4 and count and business["review_count"] > 0:
        opportunity = f"Your listing shows {source_fact}; a clear mobile-friendly website could make it easier for interested visitors to contact you."
    elif site_exists:
        opportunity = "I'd love to share a few ideas for making the website's contact and visit information easier to find on mobile."
    else:
        opportunity = "I'd love to explore a simple mobile-friendly website that makes your business information and contact options easy to find."
    if site_exists:
        email_opportunity = "Your listing includes a website link. I can prepare a small, tailored preview of improvements to mobile contact details and visitor information, if useful."
    else:
        email_opportunity = "I couldn't confirm a website link from the listing information I have. If you don't already have a site, I can prepare a simple local preview; if you do, I'd be happy to adapt the idea to it."
    if rating and score >= 4 and count and business["review_count"] > 0:
        email_context = f"The listing shows {source_fact}. I'd focus the design on accurate information and a clear contact action, with reviews used only after approval."
    elif topics:
        email_context = f"The available reviews mention {topics[0][0]}; I'd focus on {topics[0][1]}, without making unverified claims."
    else:
        email_context = "I'd focus on accurate contact information, a clear mobile layout and content that you approve."

    whatsapp = [intro, opportunity, "Would you be open to seeing a short, no-obligation website preview?"]
    email = [
        f"Subject: A website idea for {name}",
        "",
        f"Hi {name} team,",
        "",
        email_opportunity,
        email_context,
        "",
        "Would you be open to a quick look at a local preview? There is no obligation.",
        "",
        "Thanks for your time.",
    ]

    audit1 = ("A website link is recorded in the profile. Its availability, mobile layout and contact flow "
              "have not been inspected; verify them before recommending changes." if site_exists else
              "No website link was captured in the supplied profile. Confirm whether a site already exists; "
              "if not, propose a simple mobile-first page with verified business information.")
    audit2 = f"The supplied listing shows {source_fact}. " if source_fact else "No reliable aggregate rating or review count was supplied. "
    if excerpts:
        audit2 += f"{excerpts} review excerpt{'s' if excerpts != 1 else ''} available."
        if topics:
            audit2 += " Topics mentioned: " + "; ".join(t[0] for t in topics) + ". "
        else:
            audit2 += " "
        audit2 += "Confirm accuracy and permission before using reviews; omit sensitive or identifying patient details."
    else:
        audit2 += "No review text captured; do not invent testimonials."
    if rating and score < 4:
        audit2 += " Prioritize accurate information and a clear feedback/contact route; do not promise rating improvements."
    audit3 = ""
    if fields:
        audit3 += "The profile includes " + ", ".join(fields) + ". Validate and display these prominently. "
    if missing:
        audit3 += "Confirm missing " + ", ".join(missing) + " before adding them. "
    if topics:
        audit3 += "Consider " + "; ".join(t[1] for t in topics) + ". "
    audit3 += "Use a genuine phone or contact action; do not invent booking, offers, services or results."

    header = ("**FICTIONAL SAMPLE — layout only. Never send or publish.**" if sample else
              "**DRAFT — verify facts and obtain CEO approval before sending.**")
    markdown = (
        "# Client outreach pack\n\n" + header + "\n\n"
        "## WhatsApp opener (3 lines)\n\n```text\n" + "\n".join(whatsapp) + "\n```\n\n"
        "## Short email pitch\n\n```text\n" + "\n".join(email) + "\n```\n\n"
        "## Website audit (profile-based; no live website inspection)\n\n"
        "1. **Website presence:** " + audit1 + "\n"
        "2. **Rating and reviews:** " + audit2 + "\n"
        "3. **Contact and visit information:** " + audit3 + "\n\n"
        "## Approval boundary\n\n"
        "Local draft only. Sending WhatsApp messages or emails, making calls, publishing a site, "
        "or contacting the business by any channel requires CEO approval. Confirm the recipient, "
        "listing facts, contact permission and any review/asset rights before outreach.\n"
    )
    return markdown.encode("utf-8"), "link_recorded" if site_exists else "link_not_captured"


def validate_output(value: str, force: bool):
    out = safe_path(value)
    if (out.name != "pitch.md" or out.parent.parent.name != "clients" or
            not SLUG.fullmatch(out.parent.name) or RESERVED.fullmatch(out.parent.name)):
        raise PitchError("Output must be clients/<slug>/pitch.md with a safe lowercase slug.")
    existing = regular(out, required=False)
    if existing and not force:
        raise PitchError("pitch.md already exists. Use --force only after approval.")
    return out


def write_pitch(out: Path, content: bytes, force: bool):
    validate_output(str(out), force)
    out.parent.mkdir(parents=True, exist_ok=True)
    validate_output(str(out), force)
    if not force:
        with out.open("xb") as stream:
            stream.write(content)
        return
    # Replace the one intended regular file atomically, never truncate a hard link.
    fd, temporary = tempfile.mkstemp(prefix=".deskwork-pitch-", dir=out.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(content)
        validate_output(str(out), True)
        os.replace(temporary, out)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def main(argv=None, *, bundle=False, profile_bytes=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", help="clients/<slug>/profile.json")
    parser.add_argument("--out", required=True, help="clients/<slug>/pitch.md")
    parser.add_argument("--dry-run", action="store_true", help="Validate inputs and output; write nothing")
    parser.add_argument("--sample", action="store_true", help="Use clearly fictional demo data")
    parser.add_argument("--force", action="store_true", help="Explicitly replace an existing pitch.md")
    args = parser.parse_args(argv)
    try:
        if bundle:
            # Paths are broker identifiers. Never stat the host or read a profile from disk.
            out = Path(args.out)
            if (not re.fullmatch(r"clients/[a-z0-9][a-z0-9_-]{0,62}/pitch[.]md", args.out)
                    or RESERVED.fullmatch(out.parent.name) or args.force or args.dry_run):
                raise PitchError("Invalid broker output or options.")
            if args.sample:
                if args.profile is not None or profile_bytes is not None:
                    raise PitchError("Sample builds cannot include a profile.")
            elif args.profile != f"clients/{out.parent.name}/profile.json" or profile_bytes is None:
                raise PitchError("Expected an approved profile for this client.")
            profile = Path(args.profile) if args.profile else None
        else:
            out = validate_output(args.out, args.force)
            profile = safe_path(args.profile) if args.profile else None
        if profile is not None and profile != out.parent / "profile.json":
            raise PitchError("Profile must be profile.json in the same client directory.")
        data = profile_data(profile, args.sample, profile_bytes)
        content, presence = make_pitch(data, args.sample)
        if bundle:
            print(json.dumps({"pitch.md": content.decode("utf-8")}))
            return 0
        if not args.dry_run:
            write_pitch(out, content, args.force)
        print(json.dumps({"status": "dry_run" if args.dry_run else "completed",
                          "sample": args.sample, "output": str(out),
                          "planned_files": ["pitch.md"], "website_status": presence,
                          "files_written": not args.dry_run, "network": False,
                          "sent": False, "outreach": "Require CEO Approval"}, ensure_ascii=False, indent=2))
        return 0
    except (PitchError, OSError, ValueError) as exc:
        print(json.dumps({"status": "error", "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
