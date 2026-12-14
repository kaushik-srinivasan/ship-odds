# Ship Odds privacy policy

Last updated: December 2026.

Ship Odds is an Atlassian Forge app for Jira. It runs entirely on Atlassian's infrastructure.

**What it reads.** When you open a forecast, the app reads, as you and with your Jira permissions, the work items of
that project: status, issue type, parent epic, created date, due date and the date the item was done. It uses them
to compute the forecast and discards the issue data afterwards (only the summary described below is cached). When
used through Rovo, action results (forecast text) are processed by Atlassian Rovo under Atlassian's terms.

**What it stores.** In Forge storage: its settings (history window in weeks), any per-project "Forecast as of" dates
an administrator sets (project key + date), and a per-project cached track-record summary (counts of finished epics
and how many 85% dates held; refreshed daily). If an administrator creates the demo project, a synthetic demo history
(made-up finished items per day) is kept as a property on that project. It stores no personal data: no names,
account IDs, emails or issue content.

**What it sends elsewhere.** Nothing: no external egress, and no data leaves your site. (Rovo processes action results as described above.)

**What it writes.** Two things, and only when someone asks:
- In Rovo chat, when you ask the Ship Odds agent to flag an epic (and confirm), it adds or updates one forecast
  comment on that epic and adds or removes the label `ship-odds-at-risk`, as you and with your Jira permissions.
- When a Jira administrator clicks "Create the demo project" (or rebuild/remove), the app creates or deletes the
  `SHIPDEMO` project and its issues. A daily job moves the demo epics' due dates forward.

It changes nothing else in any project.

**Removal.** Uninstalling the app deletes its Forge storage (settings, Forecast-as-of dates, cached track-record
summaries). The demo project (`SHIPDEMO`) with its demo history property, and any comment or label written by the
flag action, stay in your Jira until you remove them. Removing the demo project (from the app's settings page)
removes the demo history with it.

**Contact.** Questions: open an issue at https://github.com/kaushik-srinivasan/ship-odds/issues.
