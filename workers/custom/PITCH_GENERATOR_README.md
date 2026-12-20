# Standalone client pitch generator

Python 3.11+ standard library only. No package installation, model, API key,
external requests, or paid service. From the Deskwork root on Windows:

```powershell
py -3 -m py_compile workers/custom/pitch_generator.py
```

## Draft from a collected business profile

The profile and output must belong to the same `clients/<slug>/` directory.
The first command validates inputs and shows the output plan without creating
or modifying files.

```powershell
py -3 workers/custom/pitch_generator.py --profile clients/example-clinic/profile.json --out clients/example-clinic/pitch.md --dry-run
py -3 workers/custom/pitch_generator.py --profile clients/example-clinic/profile.json --out clients/example-clinic/pitch.md
```

## Test offline with fictional data

```powershell
py -3 workers/custom/pitch_generator.py --sample --out clients/demo-clinic/pitch.md --dry-run
py -3 workers/custom/pitch_generator.py --sample --out clients/demo-clinic/pitch.md
```

You can also supply a scraper-created sample profile with `--sample --profile`.
The generated sample is unmistakably marked fictional; never send it.

## Output

`clients/<slug>/pitch.md` contains a copy-ready, exactly three-line WhatsApp
opener, short email pitch with subject, and a three-point profile-based website
audit. The audit uses the supplied rating, review count, neutral review topics
and available contact information. Missing website metadata is an unconfirmed
gap, not proof that the business has no website. No live website inspection or
identity verification is performed. Review excerpts and reviewer names are not
quoted, and no services, outcomes, prices or testimonials are invented.

Existing files are protected; use `--force` only to replace an approved pitch:

```powershell
py -3 workers/custom/pitch_generator.py --profile clients/example-clinic/profile.json --out clients/example-clinic/pitch.md --force
```

The CLI rejects parent traversal, symlinks (including Windows junctions/reparse
points), hard-linked input or output files, and cross-client destinations. Use
a private workspace without concurrent directory changes. The CLI returns a
JSON status; exit codes are 0 for success, 1 for validation/output errors, and 2
for invalid arguments. Dry runs perform no writes.

**Require CEO Approval:** this worker only prepares a draft. Verify the listing,
website presence, recipient and contact permission before copying or sending any
outreach. WhatsApp/email sending, calling, external contact and live deployment
are separate approval-gated actions. Keep real client data and generated
pitches local; do not commit them.
