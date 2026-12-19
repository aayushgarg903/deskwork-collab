# Clinic workers (standalone)

These files do not change Deskwork's server, engine, dashboard, verifier or agent
registry. No paid API or API key is required. Run only as an authorized local
workflow: Jerry/any future agent must pass the exact network, file and execution
actions through Deskwork's permission gate. No deployment is performed.

## Setup on Windows

From the Deskwork repository root, install Python 3.11+ and run:

```powershell
py -3 -m pip install playwright beautifulsoup4 requests
py -3 -m playwright install chromium
py -3 -m py_compile workers/custom/gmaps_scraper.py
```

The package install and browser download require internet access. No packages are
needed for the offline dry-run, sample mode, or syntax check.

## Usage

Pass a direct HTTPS Google Maps place/Google Business listing URL (including
common Maps short links) and a **fresh** client destination. A slug must be
lowercase letters/digits with optional hyphens or underscores.

Preview without networking or file writes:

```powershell
py -3 workers/custom/gmaps_scraper.py "https://www.google.com/maps/place/Example+Clinic" "clients/example-clinic" --dry-run
```

Test offline (writes explicitly fictional data; never publish):

```powershell
py -3 workers/custom/gmaps_scraper.py "https://www.google.com/maps/place/Example+Clinic" "clients/sample-clinic" --sample
```

Collect a real, approved listing (replace URL/slug; default 5 reviews, 8 photos):

```powershell
py -3 workers/custom/gmaps_scraper.py "https://maps.app.goo.gl/YOUR_REAL_LISTING_ID" "clients/real-clinic" --max-reviews 5 --max-photos 8
```

Set either limit to 0 to skip that item (maximum 20 each). The browser uses a
fresh anonymous English-language session; it does not log in, solve challenges,
bypass consent screens or scrape private information. Review order is the visible
listing order, not a guaranteed ranking. Respect applicable service terms and
permissions; use a direct listing or business-supplied data if collection is
unavailable. The selectors and available fields can change, so live collection
is best-effort and should be validated on the target listing.

## Expected output

```
clients/
  real-clinic/
    profile.json
    assets/
      photo-<content-hash>.jpg
      photo-<content-hash>.png
      photo-<content-hash>.webp
```

`profile.json` includes schema version, sample flag, source URL/time, resolved
URL, business name/category/address/phone/hours/rating/review count, visible
review excerpts and authors, relative photo paths/source URLs/hashes, and
warnings for missing fields or download failures. Unknown data remains null or
empty. Photos are deduplicated and limited to verified image signatures;
reuse permission is marked unverified for every download. Sample mode creates
an empty `assets/` directory, never fake photos.

The CLI returns 0 for a completed collection (possibly partial, read warnings),
dry-run or sample; 1 for a collection/output error; 2 for invalid CLI syntax.
It never replaces an existing profile or a nonempty assets directory. If an
interrupted collection leaves assets behind, inspect them and use a new slug.
Keep generated client files local; do not commit client data or credentials.
Collection does not establish rights to republish photos or reviews.

## Website handoff

Review `site_builder_skill.md`, the actual profile and local
`design_references/` screenshots before building a local preview. Do not use
sample data for a real client. An approved local build must be inspected and
shown to the CEO. Vercel, Netlify, GitHub Pages and every other public deployment
**Require CEO Approval**.
