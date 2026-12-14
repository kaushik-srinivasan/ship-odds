# Ship Odds: delivery forecasts for Jira

"When will this epic ship?" usually gets a single date built from estimates. That date is a guess, and nobody can
say how likely it is.

Ship Odds is an Atlassian Forge app (Jira only) that answers in probabilities instead. It replays your team's own
recent throughput through a Monte Carlo simulation, 10,000 simulated futures, and tells you:

- **On every epic:** the chance of finishing by the due date (when the epic has one), plus the model's 50%, 85% and
  95% finish dates and a probability curve.
- **What if:** cut or add items, change how much of the team works on the epic, or change capacity, and recalculate.
- **On every project:** open epics ranked by their chance of making the due date, and how many items the team will
  finish by a date at 50/85/95% confidence.
- **Forecast check:** replays your own finished epics, re-forecasting each as of the day half its items were done
  using throughput and status as known then (epic membership is read as of today), and reports how often the 50% and 85% dates held.
- **In Rovo chat (optional):** a `Ship Odds` agent with five actions: forecast an epic, list epics at risk, find the
  smallest scope cut, check past forecast accuracy, and flag an epic's risk (after a Confirm card). What-if is part of the forecast-an-epic action, not a sixth action.

Every forecast lists what it rests on and warns when history is thin, the team is slowing or scope is growing.

## Status and availability

- Free to use. **Not on the Atlassian Marketplace**: install it through a Forge installation link, which is given in the
  testing instructions of the Devpost submission (installing needs a Jira site admin; forecasts need enough
  finished-work history; the Rovo agent features need Rovo).
- Built for Atlassian Codegeist. Jira Cloud only.
- It reads Jira as the viewing user, has no external egress; Forge storage holds only settings, per-project "Forecast as of" dates and a cached track-record summary (no personal data), and comments and labels are written only by the flag action; in Rovo chat, Rovo processes the action results under Atlassian's terms. See [PRIVACY.md](PRIVACY.md).

## How well it works (read this before trusting a date)

We replayed forecasts on real public Apache Jira epics (the Apache Software Foundation's public Jira), using
throughput and status as known at each forecast date (epic membership is the exception: it is read as of today, see Limits). Settings were picked on three tuning projects (IGNITE, HUDI, CASSANDRA, forecasts
before 2024), then evaluated on one evaluation run of 136 forecasts (85 epics, 15 projects). The shipped model's 85%
date held **43%** of the time (95% interval 26-53%, resampling whole projects), up from 26% for the first model and
still well below 85%. Its 50% date held 29%; a single average-pace date, 10%. So the dates are better than one
average-pace date and still optimistic. The app calls them "the model's" dates, and calibration is the top roadmap
item. The Forecast check shows where your own team sits.

Limits, stated plainly:

- This is not a fresh held-out set: its projects had scored earlier versions. Separately from the 136, the only fresh
  set (8 forecasts, 4 projects) is too small to count and is not in the 43%.
- Of the 136 forecasts, 55 come from the three tuning projects (48 from IGNITE alone); on the other 81 (12 projects)
  the 85% date held 40%.
- The test only scores finished epics with at least 8 items, and the last items of an epic linger, which likely
  flatters the model.
- Epic membership is read as it is today, not as it was at each forecast date. On 58 tuning forecasts (earlier
  model) rebuilding membership as of each date moved the 85% rate from 55.2% to 58.6%, so today's membership did not
  inflate it; this was not repeated on the evaluation set.
- Apache projects are volunteer open source, not staffed company teams.
- On 1,017 release forecasts (571 releases, 21 projects) the earlier v2 model's 85% date held 44% (36-51%).
- A track-record-adjusted 85% date was pre-registered and scored once: it held 81% (95% interval 65-88%) but added a
  median 121 days when the typical epic finished in about 28 days, so it was not shipped.

## How it works

1. **History:** work items (not epics or sub-tasks) moved to Done in the project during the last 12 weeks
   (configurable, 4 to 52). These become a list of items finished per calendar day.
2. **Team focus:** an epic rarely gets the whole team. Its share is the fraction of the team's finished work that
   belonged to it over the last 42 days. Each simulated future draws its own share around that observed value, so a
   short or noisy record widens the range instead of faking precision. You can override the share in the what-if.
3. **Scope growth:** items added to the epic after its first week, per day, are added during the simulation too.
4. **Simulation:** each simulated future walks forward day by day, drawing a random past day's output, until the open
   items are done. The random seed comes from the inputs, so the same question gets the same answer on the panel,
   the project page and in Rovo.

## Try it (about 5-10 minutes including install)

You need a Jira Cloud site where you are a Jira administrator. Rovo is optional (step 6 only).

1. Install the app from the installation link above.
2. Go to **Jira settings > Apps > Ship Odds** and click **Create the demo project** under "Try it in one click".
   Keep the page open: setup runs in short steps driven by the page and takes about 50 seconds. This creates project
   `SHIPDEMO` with four epics and 73 open work items for a fictional payments team.
3. Open **SHIPDEMO-1 Card vault migration** and expand **Ship Odds** in the right-hand panel: you should see about a
   25% chance of making the due date (Unlikely) and the 50/85/95% dates.
4. Under **What if...**, enter 6 in **Cut items** and click **Recalculate**: the odds rise to about 3 in 4 (At risk).
5. Open the **SHIPDEMO** project and click **Ship Odds** in the sidebar: epics ranked by risk, how many items by a
   date, throughput, and the Forecast check tab.
6. Optional, if Rovo is enabled: open Rovo chat, choose the **Ship Odds** agent and use a conversation starter, for
   example "Will SHIPDEMO-1 make its due date? What if we cut 6 items?". "Flag SHIPDEMO-1 if it's at risk" shows a
   Confirm card, then writes one forecast comment and the label `ship-odds-at-risk` on the epic.
7. Clean up: on the admin page click **Remove demo project**.

**About the demo data.** Jira does not let anyone backdate when work was finished, so a new project has no history.
The demo project therefore uses **synthetic past throughput** (about 12 weeks), stored on the demo project and
labelled "Synthetic demo history" on every screen and in every Rovo answer. Its epics and work items are real Jira
issues, and every forecast is computed live from them (add or remove items and the odds move). Your other projects
always use real data only. The 25% and 74% figures above come from the saved demo data with a fixed simulation seed,
not from a fresh production run; the demo's due dates move forward daily so the example stays the same.

On the demo project the Forecast check shows "Demo project: nothing real to check", followed by a **Replay on a real
public project** section: the same check run on 10 epics from public Apache IGNITE Jira history bundled with the app
(dates and counts only, epics renamed E1, E2 and so on; the 85% date held for 4 of 10). On a project of your own
with at least 3 epics finished in the last 52 weeks it checks your own epics instead.

## Permissions and data

- Forecasts read Jira **as the person viewing them**, so nobody sees numbers built from issues they cannot browse.
- Writes happen only when asked: a Jira administrator creating or removing the demo project (the app refuses to
  delete any project that is not `SHIPDEMO` carrying its own demo marker), and a user confirming "flag epic" in
  Rovo (one comment and one label on that epic, as that user). A daily job moves the demo epics' due dates forward.
- Scopes: `read:jira-work` (forecasts), `write:jira-work` (demo issues, the demo project property, and the flag
  comment/label), `manage:jira-project` (create the demo project), `manage:jira-configuration` (delete the demo
  project the app created), `storage:app` (settings, per-project Forecast-as-of dates, a cached track-record
  summary).
- Runs entirely on Atlassian Forge: no external servers, no data leaves your site. The app stores only its
  settings, per-project Forecast-as-of dates, a cached per-project track-record summary (counts only) and, on the demo
  project, the synthetic demo history. No personal data. Uninstalling removes the Forge storage; the demo project and
  any flag comments/labels stay in Jira until you remove them. Rovo action results are processed by Atlassian Rovo. See [PRIVACY.md](PRIVACY.md).

## Development

```bash
npm install
npm test                      # unit tests + end-to-end tests over a fake Jira
forge register                # forks: the app id in manifest.yml belongs to the original app
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net --product jira
```

Code map: `src/lib/sim.js` (simulation, pure), `src/lib/history.js` (Jira reads), `src/lib/forecast.js` (shared by all
surfaces), `src/lib/calibrate.js` (forecast check), `src/lib/mincut.js` (smallest scope cut), `src/lib/flag.js` (flag
an epic), `src/lib/demo.js` (demo project), `src/frontend/*.jsx` (UI Kit), `src/index.js` (resolvers and Rovo
actions), `manifest.yml` (modules, scopes), `resources/agent/` (Rovo agent prompt and icon).

`scripts/seed.mjs` seeds or removes the demo project from a terminal (needs your own site, email and API token as
environment variables). `scripts/build-replay.mjs` rebuilds the bundled public replay from a local cache of Apache's
public Jira search results (pass the cache folder as an argument or set `REPLAY_CACHE`; there is no default).

## Data attribution

The bundled replay (`src/data/replay-ignite.json`) contains only issue dates and counts from the Apache Software
Foundation's public Jira (issues.apache.org/jira), project IGNITE, with epics anonymised. Ship Odds is not
affiliated with, endorsed by or sponsored by the Apache Software Foundation; Apache, Apache Ignite, Apache Hudi and
Apache Cassandra are trademarks of the Apache Software Foundation.

The bundled replay is a derived dataset of issue dates and counts; it is not part of the MIT-licensed code and remains
subject to the Apache Software Foundation's terms for its Jira data.

Atlassian, Jira, Forge and Rovo are trademarks of Atlassian. This project is not affiliated with Atlassian beyond
being a Forge app.

## License

MIT, see [LICENSE](LICENSE).
