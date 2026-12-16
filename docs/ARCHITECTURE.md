# How the status page is put together

This is the map of every moving part: what runs where, what it depends on,
which secrets and permissions it uses, what can change under it, and who can
put content on the page. Keep it up to date when one of these changes.

```mermaid
flowchart LR
  subgraph Sources
    UR[UptimeRobot<br>api.uptimerobot.com]
    RSS[report.nrec.no<br>RSS feed]
    GHI[GitHub issues<br>labelled]
    MSG[messages/ files<br>in the repo]
    EP[NREC endpoints<br>fallback checks]
  end
  subgraph GitHub["GitHub (norcams/nrec-status)"]
    WF[Actions workflow<br>status.yml]
    DATA[(data branch<br>JSON, public)]
    PAGES[GitHub Pages<br>status.nrec.no]
  end
  subgraph Browser
    PAGE[index.html / news.html]
  end
  UR --> WF
  RSS --> WF
  GHI --> WF
  MSG --> WF
  EP --> WF
  WF <--> DATA
  WF --> PAGES --> PAGE
  PAGE -- live status every 2 min --> UR
  PAGE -- icon font --> CDN[cdnjs.cloudflare.com]
```

## 1. Components

| Part | What it is | Where it lives |
|---|---|---|
| Code and config | Node scripts, page template, CSS/JS, `config/site.json` | `main` branch |
| Messages | Markdown/text files with a small header | `messages/` on `main` |
| Issue forms | Incident, maintenance and news forms | `.github/ISSUE_TEMPLATE/` |
| Workflow | Collects data, builds and deploys the site | `.github/workflows/status.yml` |
| Collected data | `checks.json`, `news.json`, `issues.json` | `data` branch, replaced by one commit each run |
| The site | Static files built by the workflow | GitHub Pages, custom domain `status.nrec.no` |

Nothing runs on NREC infrastructure, on purpose: the page must work when
NREC is down. The one exception is DNS (see section 7).

## 2. What happens in one run

Triggers: push to `main`, any issue or issue-comment change, manual start
(Actions tab, or the API from an external cron job), and GitHub's own
schedule as a backup. Only one run at a time (`concurrency: status`).

1. Check out `main`, install Node 24, `npm ci` (exact versions from
   `package-lock.json`).
2. On push or manual runs: make sure the labels `incident`, `maintenance`,
   `news` exist (`gh label create`).
3. Restore the previous data from the `data` branch.
4. `scripts/collect.mjs`
   - UptimeRobot: one `getMonitors` call per monitor key (v2 API).
   - Fallback: for an endpoint without a working key, a plain HTTPS request
     from the GitHub runner to its `url`.
   - `report.nrec.no` RSS feed.
   - GitHub issues with a status label, and their comments (REST API).
   - A failed source keeps the last good copy.
5. Force-push the new data as a single commit to the `data` branch.
6. `scripts/build.mjs` + `src/page.mjs`: render `index.html`, `news.html`,
   `feed.xml`, `status.json`, `badges/*.json`. Usage metrics are off
   (`usage.show: false`).
7. Upload and deploy to GitHub Pages (`github-pages` environment, `main` only).

## 3. Dependencies

### Build time (GitHub Actions)

| Dependency | Version | Pinned how | Owner |
|---|---|---|---|
| `actions/checkout` | v7 | major tag | GitHub |
| `actions/setup-node` | v7 | major tag | GitHub |
| `actions/configure-pages` | v6 | major tag | GitHub |
| `actions/upload-pages-artifact` | v5 | major tag | GitHub |
| `actions/deploy-pages` | v5 | major tag | GitHub |
| Runner image | `ubuntu-latest` | moves with GitHub | GitHub |
| Node.js | 24 | major version | via setup-node |
| `gh` CLI | preinstalled on runner | moves with image | GitHub |
| `marked` | 15.0.12 | lockfile | npm, MIT |
| `node-emoji` | 2.2.0 | lockfile | npm, MIT |
| transitive: `@sindresorhus/is`, `char-regex`, `emojilib`, `skin-tone`, `unicode-emoji-modifier-base` | lockfile | lockfile | npm, MIT |

Only GitHub-owned actions are used. npm packages run only during the build;
none of them is shipped to visitors.

### In the visitor's browser

| What | From | Notes |
|---|---|---|
| HTML, CSS, `status.js`, images | the site itself | Bootstrap CSS and `nrec.css` are copied from nrec.no, not loaded from a CDN |
| Font Awesome 7.0.1 | `cdnjs.cloudflare.com` | pinned version with a Subresource Integrity hash: a changed file is refused, the page then just lacks icons |
| Live status | `api.uptimerobot.com` | only when `live.enabled` is true; read-only `getMonitors` calls with monitor-specific keys |
| Link preview image | `nrec.no` | `og:image`, used by chat apps and social sites |

No cookies, no analytics, no third-party scripts. `localStorage` holds the
last live answers for 2 minutes.

## 4. Secrets, keys and permissions

| Item | Kind | Used by | Exposure |
|---|---|---|---|
| `GITHUB_TOKEN` | automatic, per run | labels, issues, `data` push, Pages | expires when the run ends |
| `UPTIMEROBOT_MONITOR_KEYS` | repository **secret** | collect and build steps | masked in logs; with live updates on, the monitor-specific keys (`m…`) are **published in the page** |
| `UPTIMEROBOT_MONITOR_KEYS` | repository **variable** (optional, unused) | same | shown in the public logs; only `m…` keys are accepted from it |

Workflow permissions (`status.yml`): `contents: write` (push the `data`
branch), `issues: write` (create labels; reading needs only read),
`pages: write` and `id-token: write` (deploy to Pages).

Rules that keep this safe:

- Only **monitor-specific** UptimeRobot keys belong here. Each reads one
  monitor's status and nothing else (checked after UptimeRobot's fix of
  29 Nov 2026). The account's main and read-only keys must never be used:
  they read the whole shared account, including alert contacts.
- The build stops if a key-like string appears in `config/site.json`, and
  only `m…` keys are ever written into the page.
- The `data` branch is public: only the fields the page shows are stored
  (status, uptime, response time, time of last change), never full monitor
  records.

## 5. Who can put content on the page

| Source | Who | How it is rendered |
|---|---|---|
| `messages/` files | anyone who can push to `main` or get a PR merged | Markdown, **trusted**: raw HTML allowed |
| GitHub issues | authors with association OWNER, MEMBER or COLLABORATOR, or listed in `issues.trustedUsers`; same rule per comment | Markdown, raw HTML shown as text, only `http(s)`/`mailto` links kept |
| report.nrec.no | whoever can post there | plain text, escaped, URLs linked |
| UptimeRobot | NREC's monitors | monitor name, status, numbers |

Anyone can open an issue on the public repo; it only appears on the page if
it has a status label **and** a trusted author.

## 6. What can change under us

| Moving part | What could happen | Effect | How we'd notice |
|---|---|---|---|
| GitHub Actions major tags (`@v7` …) | new releases within the major version, or a major version reaching end of life | build could break; deprecation warnings in runs | run log / failed run |
| Node 24, `ubuntu-latest` | runner image updates | rarely breaks plain Node scripts | failed run |
| npm packages | only change when the lockfile is updated | none until someone updates | — |
| UptimeRobot **v2 API** | v2 is called "legacy"; v3 does not accept monitor keys | if v2 is retired, collection and live updates stop | endpoints fall back to own checks, live updates stop |
| UptimeRobot key scope | the 29 Nov fix is UptimeRobot's; a regression would widen what published keys can read | keys in the page could read more | re-run the key audit after any announcement |
| UptimeRobot rate limit | 400 requests/min on Scale 200 | many visitors in an outage could be refused | page backs off; HTTP 429 in browser console |
| report.nrec.no RSS | format or address change | news from it stops; last copy is kept | notice on the news page |
| GitHub's schedule | delayed or skipped runs | page data gets old | "may be out of date" warning after 45 min |
| GitHub issue API / author association | association depends on org membership visibility | issue messages can disappear | compare with open labelled issues |
| shields.io endpoint badges | format change | README badges break | README |
| Font Awesome on cdnjs | file removed or changed | icons missing, page still works | visual |

## 7. Requirements and settings outside the code

- **Pages**: Settings → Pages → Source *GitHub Actions*; custom domain
  `status.nrec.no`, *Enforce HTTPS* on.
- **DNS**: `status.nrec.no CNAME norcams.github.io`. The status page's own
  name depends on the `nrec.no` zone: if that zone is served only by NREC's
  name servers, an NREC DNS outage also hides the status page. Keep at least
  one name server for `nrec.no` outside NREC.
- **Environment** `github-pages`: deployments allowed from `main`.
- **Actions** (repo and org): Actions enabled, GitHub-owned actions allowed,
  workflows allowed to request the permissions above.
- **Secret** `UPTIMEROBOT_MONITOR_KEYS`, one `name=key` line per monitor;
  names match endpoint ids in `config/site.json`.
- **External trigger** (optional): a fine-grained token for this repo only,
  with *Actions: read and write*, used by a cron job outside NREC.

## 8. Ways to keep control

Suggested, not set up yet:

- **Branch protection on `main`**: require a pull request and one review.
  Changes to the workflow, scripts and config then can't go in unseen.
  Issue messages are unaffected, since they don't touch `main`.
- **CODEOWNERS**: require review by named people for
  `.github/workflows/`, `scripts/`, `src/`, `config/` and `package*.json`.
- **Dependabot** for `github-actions` and `npm`: proposes updates as pull
  requests, so versions only change through review.
- **Pin actions to commit SHAs** instead of `@v7`, if you want updates to
  happen only through those pull requests.
- **Reduce `issues: write` to `issues: read`** and create the three labels
  by hand once, if you prefer the smallest permissions.
- **Review checklist** for pull requests: new external host? new secret or
  permission? new npm package? anything written to the `data` branch or the
  page that comes from outside?
