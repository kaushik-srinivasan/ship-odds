// Project page: every open epic ranked by its chance of being late, "how many by date", and team throughput.
import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, { BarChart, Box, DynamicTable, Heading, Inline, Link, Lozenge, SectionMessage, Select, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text, Tooltip, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';

const bandLook = { green: 'success', amber: 'moved', red: 'removed', none: 'default' };
const bandWord = { green: 'Likely', amber: 'At risk', red: 'Unlikely', none: 'No due date' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pct = (p) => (p == null ? '-' : `${Math.round(p * 100)}%`);
const nice = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '-');
const tile = xcss({ backgroundColor: 'color.background.neutral', borderRadius: 'border.radius', padding: 'space.200', minWidth: '180px' });
const HORIZONS = [7, 14, 21, 28, 42, 56, 90].map((d) => ({ label: d % 7 === 0 ? `${d / 7} week${d === 7 ? '' : 's'}` : `${d} days`, value: d }));

const CheckRows = ({ rows, replay = false }) => (
  <DynamicTable
    head={{ cells: [
      { key: 'epic', content: 'Epic' },
      { key: 'asof', content: 'Forecast made on' },
      { key: 'p85', content: '85% date' },
      { key: 'finish', content: 'Actual finish' },
      { key: 'hit', content: 'Result' },
    ] }}
    rows={rows.map((r) => ({
      key: r.key,
      cells: [
        { key: 'epic', content: replay ? `${r.key} (${plural(r.scope, 'item')})` : <Link href={`/browse/${r.key}`}>{`${r.key} ${r.summary}`}</Link> },
        { key: 'asof', content: nice(r.asOf) },
        { key: 'p85', content: nice(r.p85) },
        { key: 'finish', content: nice(r.finish) },
        { key: 'hit', content: <Lozenge appearance={r.hit85 ? 'success' : 'removed'}>{r.hit85 ? 'Held' : 'Missed'}</Lozenge> },
      ],
    }))}
  />
);

function PublicReplay({ replay }) {
  if (!replay?.n) return null;
  return (
    <Stack space="space.150">
      <Heading size="small">Replay on a real public project</Heading>
      <SectionMessage appearance="information" title={`Real, public Apache ${replay.project} Jira history (dates only), bundled with the app; not your data.`}>
        <Text>{`The same forecast check, run on ${plural(replay.n, 'epic')} that Apache ${replay.project} finished between ${nice(replay.windowFrom)} and ${nice(replay.windowTo)}. Each was re-forecast as of the day half of its items were done, using only work finished before that day, then compared with its real finish. Only dates and item counts are bundled: no titles, no people, and the epics are renamed E1, E2 and so on.`}</Text>
      </SectionMessage>
      <Inline space="space.200" shouldWrap>
        <Tile label="Epics replayed" value={String(replay.n)} sub={`Apache ${replay.project}, public Jira`} />
        <Tile label="85% date held" value={pct(replay.rate85)} sub={`${replay.hits85} of ${replay.n}; a calibrated forecast holds about 85%`} />
        <Tile label="50% date held" value={pct(replay.rate50)} sub={`${replay.hits50} of ${replay.n}; a calibrated forecast holds about half`} />
      </Inline>
      <Text>{replay.rate85 < 0.75 ? "On this open-source project the model's dates ran optimistic: treat the 85% date as a model estimate, not a promise, and check it against your own finished epics once you have some." : "On this project the model's dates held about as often as they should."}</Text>
      <CheckRows rows={replay.rows} replay />
      <Text size="small" color="color.text.subtle">{`Source: ${replay.attribution} Volunteer open-source projects are not a staffed company team, so your own record may differ.`}</Text>
    </Stack>
  );
}

function ForecastCheck({ check, load }) {
  // Loads when the panel first renders (the tab's onChange also asks; the request is made once).
  useEffect(() => {
    load();
  }, []);
  if (!check) return <Spinner label="Replaying your finished epics" />;
  if (!check.ok) return <SectionMessage appearance="error" title="No forecast check"><Text>{check.message}</Text></SectionMessage>;
  if (check.source === 'demo') {
    return (
      <Stack space="space.200">
        <SectionMessage appearance="warning" title="Demo project: nothing real to check">
          <Text>The forecast check replays a team's own finished epics. This demo project's past throughput is synthetic and none of its epics are finished, so Ship Odds does not invent a score here. Open Ship Odds on one of your own projects to see how its dates would have held on your history.</Text>
        </SectionMessage>
        <PublicReplay replay={check.replay} />
      </Stack>
    );
  }
  const how = `Each epic finished in the last ${check.windowWeeks} weeks (up to the ${check.maxEpics || 20} most recent, at least 4 items, every item Done) was re-forecast as of the day half of its items were done, using only work finished before that day. Its real finish is then compared with the 50% and 85% dates.`;
  if (!check.enough) {
    return (
      <Stack space="space.200">
        <SectionMessage appearance="information" title="Not enough finished epics yet">
          <Text>{`Ship Odds found ${plural(check.n, 'finished epic')} it could check in the last ${check.windowWeeks} weeks and needs at least 3 to say anything useful.`}</Text>
          <Text>{how}</Text>
        </SectionMessage>
        <PublicReplay replay={check.replay} />
      </Stack>
    );
  }
  const good = check.rate85 >= 0.75;
  return (
    <Stack space="space.150">
      <SectionMessage appearance={good ? 'success' : 'warning'} title={check.verdict}>
        <Text>{how}</Text>
      </SectionMessage>
      <Inline space="space.200" shouldWrap>
        <Tile label="Epics checked" value={String(check.n)} sub={`Finished in the last ${check.windowWeeks} weeks`} />
        <Tile label="85% date held" value={pct(check.rate85)} sub={`${check.hits85} of ${check.n}; a calibrated forecast holds about 85%`} />
        <Tile label="50% date held" value={pct(check.rate50)} sub={`${check.hits50} of ${check.n}; a calibrated forecast holds about half`} />
      </Inline>
      <CheckRows rows={check.rows} />
      <Text size="small" color="color.text.subtle">{`Small samples swing a lot: with ${check.n} epics, one epic moves the rate by ${Math.round(100 / check.n)} points. Epic membership is as it is today, so items moved out of an epic are not counted.${check.truncated ? ' Very long history: only the most recent 3,000 finished items were read, so older epics may be skipped.' : ''}`}</Text>
    </Stack>
  );
}

const Tile = ({ label, value, sub }) => (
  <Box xcss={tile}>
    <Stack space="space.050">
      <Text color="color.text.subtle">{label}</Text>
      <Heading size="large">{value}</Heading>
      {sub && <Text size="small" color="color.text.subtle">{sub}</Text>}
    </Stack>
  </Box>
);

function App() {
  const [data, setData] = useState(null);
  const [horizon, setHorizon] = useState(14);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState(null);
  const checkAsked = useRef(false);

  const loadCheck = async () => {
    if (checkAsked.current) return;
    checkAsked.current = true;
    try {
      setCheck(await invoke('calibration'));
    } catch (e) {
      setCheck({ ok: false, message: 'The forecast check could not load. Refresh to try again.' });
    }
  };

  const load = async (h) => {
    setBusy(true);
    try {
      setData(await invoke('project', { horizonDays: h }));
    } catch (e) {
      setData({ ok: false, message: 'Ship Odds could not load. Refresh to try again.' });
    }
    setBusy(false);
  };
  useEffect(() => {
    load(horizon);
  }, []);

  if (!data) return <Spinner label="Simulating every open epic" />;
  if (!data.ok) return <SectionMessage appearance="error" title="No forecast"><Text>{data.message}</Text></SectionMessage>;

  const dated = data.epics.filter((e) => e.due && e.ok);
  const late = dated.filter((e) => e.band !== 'green');
  const rows = data.epics.map((e) => ({
    key: e.key,
    cells: [
      { key: 'epic', content: <Link href={`/browse/${e.key}`}>{`${e.key} ${e.summary}`}</Link> },
      { key: 'due', content: e.due ? nice(e.due) : 'none' },
      { key: 'open', content: String(e.open) },
      { key: 'odds', content: e.due && e.ok ? <Inline space="space.075" alignBlock="center"><Lozenge appearance={bandLook[e.band]} isBold>{bandWord[e.band]}</Lozenge><Text weight="semibold">{pct(e.pOnTime)}</Text></Inline> : <Lozenge>{e.ok ? 'No due date' : 'No history'}</Lozenge> },
      { key: 'p85', content: nice(e.p85) },
      { key: 'slip', content: e.slipDays == null ? '-' : e.slipDays > 0 ? <Text color="color.text.danger">{`${e.slipDays} day${e.slipDays === 1 ? '' : 's'} late`}</Text> : <Text color="color.text.success">{`${-e.slipDays} day${e.slipDays === -1 ? '' : 's'} spare`}</Text> },
      { key: 'focus', content: <Tooltip content="Share of the team's finished work this epic got over the last 42 days. Change it with the what-if on the epic.">{`${Math.round(e.share * 100)}%`}</Tooltip> },
    ],
  }));
  const head = { cells: [
    { key: 'epic', content: 'Epic' },
    { key: 'due', content: 'Due' },
    { key: 'open', content: 'Open items' },
    { key: 'odds', content: 'Chance on time' },
    { key: 'p85', content: '85% likely by' },
    { key: 'slip', content: 'At 85%' },
    { key: 'focus', content: 'Team focus' },
  ] };
  const hm = data.howMany;
  const focusTotal = data.epics.reduce((t, e) => t + (e.ok && e.share ? e.share : 0), 0);

  return (
    <Stack space="space.200">
      {data.asOf && (
        <SectionMessage appearance="information" title={`As of ${nice(data.asOf)}`}>
          <Text>An administrator set this project's "Forecast as of" date for a retrospective. The history window, the start of every forecast, the due-date chances and the forecast check all use that date, not today.</Text>
        </SectionMessage>
      )}
      {data.source === 'demo' && (
        <SectionMessage appearance="warning" title="Synthetic demo history">
          <Text>This is the Ship Odds demo project. Its past throughput is made up so you can try the app on an empty site. The epics and work items are real Jira issues. On your own projects, Ship Odds uses only work your team actually finished.</Text>
        </SectionMessage>
      )}
      <Inline space="space.200" shouldWrap>
        <Tile label="Epics with a due date" value={String(dated.length)} sub={`${plural(data.epics.length, 'open epic')} in total`} />
        <Tile label="Below 85% odds" value={String(late.length)} sub={late.length ? 'Talk about these today' : 'All on track'} />
        <Tile label="Finished per week" value={data.perWeek.toFixed(1)} sub={`Last ${data.lookbackWeeks} weeks, ${plural(data.completedInWindow, 'item')}`} />
        <Tile label={`Next ${plural(hm.horizonDays, 'day')}`} value={hm.ok ? `${hm.atLeast[85]}+ items` : '-'} sub="Model, 85% confident" />
      </Inline>
      <Tabs id="tabs" onChange={(i) => { if (i === 3) loadCheck(); }}>
        <TabList>
          <Tab>Epics at risk</Tab>
          <Tab>How many by a date</Tab>
          <Tab>Team throughput</Tab>
          <Tab>Forecast check</Tab>
        </TabList>
        <TabPanel>
          <Stack space="space.100">
            <Text>Ranked by the chance of making the due date. Each number comes from 10,000 simulated futures built from the team's own history. The dates are the model's: the Forecast check tab shows how well they held on your own finished epics.</Text>
            <DynamicTable head={head} rows={rows} emptyView="No open epics in this project." />
            {focusTotal > 1.005 && (
              <Text size="small" color="color.text.subtle">{`Team focus adds up to ${Math.round(focusTotal * 100)}% across these epics, not 100%. Each epic is given at least half of an even split of the team (a floor), so an epic that got little finished work lately is not forecast as never finishing. For those epics the floor is more focus than they recently got, so their dates lean optimistic.`}</Text>
            )}
          </Stack>
        </TabPanel>
        <TabPanel>
          <Stack space="space.150">
            <Inline space="space.100" alignBlock="center">
              <Text>Looking ahead</Text>
              <Box xcss={xcss({ width: '160px' })}>
                <Select options={HORIZONS} value={HORIZONS.find((o) => o.value === horizon)} onChange={(o) => { setHorizon(o.value); load(o.value); }} />
              </Box>
              {busy && <Spinner size="small" />}
            </Inline>
            {hm.ok ? (
              <Stack space="space.100">
                <Text>By {nice(hm.until)} the team will finish:</Text>
                <Inline space="space.200" shouldWrap>
                  <Tile label="95% confident" value={`${hm.atLeast[95]}+`} sub="Cautious" />
                  <Tile label="85% confident" value={`${hm.atLeast[85]}+`} sub="The model's 85% level" />
                  <Tile label="50% confident" value={`${hm.atLeast[50]}+`} sub="Coin flip" />
                </Inline>
                <Text size="small" color="color.text.subtle">For sprint or release planning, plan from the 85% number rather than the average. These are the model's numbers: check the Forecast check tab for how well its dates held on your own history.</Text>
              </Stack>
            ) : <Text>No finished work in the lookback window yet.</Text>}
          </Stack>
        </TabPanel>
        <TabPanel>
          <Stack space="space.100">
            <BarChart data={data.weekly.map((v, i) => ({ week: `W-${data.weekly.length - i}`, items: v }))} xAccessor="week" yAccessor="items" title="Items finished per week" subtitle={data.source === 'demo' ? 'Synthetic demo history' : 'From Jira, work items moved to Done'} height={260} />
            {data.notes.map((n) => (
              <SectionMessage key={n.code} appearance={n.level === 'warn' ? 'warning' : 'information'}><Text>{n.text}</Text></SectionMessage>
            ))}
          </Stack>
        </TabPanel>
        <TabPanel>
          <ForecastCheck check={check} load={loadCheck} />
        </TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
