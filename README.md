# Hauntologies of New York

A Halloween hackathon at the CUNY Graduate Center on Friday, October 30, 3–6:30 p.m., in Room 5307. Drop in anytime.

"The future is always experienced as a haunting," writes critical theorist Mark Fisher in his 2012 essay *What is Hauntology?*, "as a virtuality that already impinges on the present, conditioning expectations and motivating cultural production."

To welcome All Hallows' Eve, please join the GC's M.A. Program in Digital Humanities and M.S. Program in Data Analysis and Visualization for Hauntologies of New York. Together, we'll develop a collaborative map of reported hauntings, spectral places and archival silences using public datasets and digitized collections. No coding experience is required.

[Register here](https://hauntologies-nyc.ailab-452.workers.dev/register). Bring your own laptop if you can, and come in costume if you'd like. Pizza, drinks and Halloween candy will be aplenty.

## Before you come

Registration asks for your name and email address and shows a receipt on the screen; it does not create a map account or send a confirmation email. CUNY addresses are accepted as they are, while guests from outside CUNY need an access code from the organizers. [Contribution access](docs/contribution-access.md) explains the two sign-ups and the steps for contributing.

## The map

The public map is live at https://hauntologies-nyc.ailab-452.workers.dev. Anyone can search places and addresses, filter by borough, place type, period and location certainty, and view aerial imagery from 1924 forward. Event registration is separate at `/register`; map accounts use verified email and a password chosen after verification.

The guides here follow the source on `main`, and the live map can trail `main` until the release owner deploys the latest revision. Signed-in contributors publish a point place, a note on a place, or an edit to a place's fields and sources directly, without a review queue. Each publication has a chosen public username and a short description of the change. A contribution can carry up to three images, and an image goes public only when its owner names its rights. Place cards show History, and contributors can revoke their own published work before deleting its private copy. The public `/activity` page lists recent publications, and the pumpkin in the title card opens Contributors, a list of public usernames with their contribution counts. Attendee-dashboard access remains blocked.

## Where to go from here

This repository holds the source for the map, the registration page and the guides that explain how they work. Read down this path until you reach the guide for your part:

1. [Contribution access](docs/contribution-access.md) explains event registration, map accounts, direct publication and the contributor controls.
2. [Direct publication and revision history](docs/direct-publication.md) sets out the publication, History, Undo, revocation and image rules.
3. [Private images](docs/private-images.md) describes image limits, uploads and who can see a saved image.
4. [Contributors and place details](docs/contributors-page.md) and [Activity and image descriptions](docs/activity-and-image-descriptions.md) document the public Contributors dropdown, the Activity page and their data limits.
5. [Area proposals and record annotations](server/EMBEDDED-CONTRIBUTIONS.md) documents legacy service envelopes for area proposals and record annotations.
6. [Running the site](docs/running-the-site.md) is for maintainers and covers local setup, settings, sign-in, email, releases and rollback. The [code-only release procedure](docs/code-only-release.md) and the [legacy publication transition](docs/legacy-publication-transition.md) branch from it.
7. [Model-assisted ingestion](server/README.md) describes the disabled backend; its [tool contract](public/ingestion/TOOL-CONTRACT.md) and [extraction skill](public/ingestion/SKILL.md) set out its boundaries if it is ever enabled.

## Run it locally

You need Node.js 22.13 or newer. Install dependencies and start the local map with:

```sh
npm run install:ci
npm run local
```

Open http://127.0.0.1:8790 to try direct publication on your own machine. `npm run dev` starts the framework development server without the account gate, so sign-in and History answer only through `npm run local`. The two synthetic accounts use the password `haunted-local-only`:

- `contributor@local.test` and `reviewer@local.test` are separate synthetic contributors. Both can publish supported changes directly; their names do not grant review roles in this mode.

The local server runs the real contribution service on SQLite in `.local/` (gitignored), image uploads included. `npm run local -- --fresh` starts over. Registration and password resets need production mail and are off locally. Run `npm run lint` and `npm test` before you open a pull request.

Build and prepare the existing Worker release with:

```sh
npm run build && node scripts/prepare-account-release.mjs
```

Preparation checks the existing Worker, account and D1 identifiers, projects the public catalog and writes `dist/server/wrangler.live.json`; it performs no deployment or database migration. Run `npm test` after preparation.

Catalog updates pushed to `main` deploy automatically after validation when the changes since the serving revision cover only `public/inventory.js` and its source-count fixture. Other reviewed changes use a manual production release. Both paths require a configured CI deployment credential. Follow the [code-only release procedure](docs/code-only-release.md) when no migration is needed; database work follows the separately authorized procedure in [Running the site](docs/running-the-site.md#release). An authorized human must separately perform the verification/reset mailbox round trip and record rollout acceptance; CI must not receive mailbox credentials. Existing manual deployment notes are historical; do not run a local `wrangler deploy` from this repository.

The existing D1 binding is `DB`. Do not put participant data, credentials or private source archives in this repository. AI is disabled, and connecting Workers Builds or granting provider access is a separate decision.

## Questions

Write to Zach Muhlbauer at zmuhlbauer@gc.cuny.edu with questions about the event or to ask for a guest access code. Problems with the site itself can be opened as issues in this repository; keep attendee names, email addresses and submission details out of them.

## License

Copyright © 2026 CUNY AI Lab, The Graduate Center, City University of New York.

This software is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (AGPL-3.0-or-later). You may use, study, change, and share it, including for commercial purposes. If you distribute a modified version, or run one as a network service that other people use, you must make its complete source code available to them under the same license.

This license applies to every version of this repository, including earlier commits. Third-party components keep their own licenses: `public/vendor/markercluster/` is Leaflet.markercluster under its own license (see its `LICENSE`).

Questions about licensing: [ailab@gc.cuny.edu](mailto:ailab@gc.cuny.edu). See CAIL's [licensing page](https://ailab.gc.cuny.edu/license/).
