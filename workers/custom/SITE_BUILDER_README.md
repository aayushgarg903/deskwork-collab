# Standalone local website builder

Python 3.11+ only; no added packages, AI APIs, internet access or paid services.
From the Deskwork repository root on Windows:

```powershell
py -3 -m py_compile workers/custom/site_builder.py
```

## Generate from a business profile

Use the scraper's schema v1 `clients/<slug>/profile.json` and optional local
`assets/` directory. The profile and output must belong to the same client.
The first command validates every input and lists planned files without writing.

```powershell
py -3 workers/custom/site_builder.py --profile clients/example-clinic/profile.json --out clients/example-clinic/site --skill workers/custom/site_builder_skill.md --dry-run

py -3 workers/custom/site_builder.py --profile clients/example-clinic/profile.json --out clients/example-clinic/site --skill workers/custom/site_builder_skill.md
```

The optional skill is checked for its approval rule, not executed. The deterministic
design implements the playbook's restrained editorial layout; it does not
interpret screenshots or run a model. Missing content is omitted with warnings.

## Offline demo and local preview

```powershell
py -3 workers/custom/site_builder.py --sample --out clients/demo-clinic/site --dry-run
py -3 workers/custom/site_builder.py --sample --out clients/demo-clinic/site
py -3 -m http.server 8000 --bind 127.0.0.1 --directory clients/demo-clinic/site
```

Open http://127.0.0.1:8000 in a browser. Stop the preview with Ctrl+C.
For a real site, replace the server directory with `clients/example-clinic/site`.
The demo is explicitly fictional (no real phone link, real reviews or fake photos).
You can also pass a scraper-produced sample profile with `--sample --profile`.

## Output and review

```
clients/
  example-clinic/
    profile.json
    assets/
    site/
      index.html
      styles.css
      script.js
      assets/                 # only when usable local photos exist
        photo-<hash>.jpg
```

The site contains supplied business details, hours, call links where the number
has a valid telephone format, a listing-derived directions link when available,
up to five supplied review excerpts in listing order, and up to eight validated
local JPEG/PNG/WebP photos. Images are copied by content hash so the preview is
self-contained. No fake services, credentials, reviews or substitute photography
are generated.

The CLI returns JSON with exact planned/generated paths and warnings. It rejects
parent traversal, symlinks (including Windows junctions/reparse points), hard-linked
input/target files and cross-client destinations. Existing generated files are
never replaced without explicit `--force`; with it, only the generated file names
are replaced and unrelated files are preserved. Use a private workspace without
concurrent edits to its paths. Example approved regeneration:

```powershell
py -3 workers/custom/site_builder.py --profile clients/example-clinic/profile.json --out clients/example-clinic/site --force
```

Every output is marked as a local preview with noindex and a restrictive content
policy. A valid phone format is not proof the number belongs to the business.
Verify details, imagery, review accuracy, patient privacy, and rights to reuse
the photos/reviews with the client before publication. The script does not
deploy, make calls, submit forms or contact the business.

**Require CEO Approval:** integrate or execute this worker through Deskwork only
after the exact input, destination, and execution plan have been approved.
Public hosting (including Vercel, Netlify and GitHub Pages), DNS, publishing
reviews/photos and any external action require separate approval. Keep generated
client profiles and sites local; do not commit them.
