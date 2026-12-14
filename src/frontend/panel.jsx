// Epic panel (jira:issueContext on Epics): the odds of making the due date, the forecast dates, and a what-if.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, ButtonGroup, Inline, Label, LineChart, Lozenge, SectionMessage, Spinner, Stack, Text, Textfield, Tooltip, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';

const bandLook = { green: 'success', amber: 'moved', red: 'removed', none: 'default' };
const bandWord = { green: 'Likely', amber: 'At risk', red: 'Unlikely', none: 'No due date' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pct = (p) => (p == null ? 'n/a' : `${Math.round(p * 100)}%`);
const nice = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'n/a');
const hero = xcss({ backgroundColor: 'color.background.neutral', borderRadius: 'border.radius', padding: 'space.150' });
const fixed = xcss({ flexShrink: '0' });

const Row = ({ label, value }) => (
  <Inline spread="space-between" alignBlock="baseline">
    <Text color="color.text.subtle">{label}</Text>
    <Text weight="semibold">{value}</Text>
  </Inline>
);

function DemoBanner() {
  return (
    <SectionMessage appearance="warning" title="Synthetic demo history">
      <Text>This is the Ship Odds demo project. Its past throughput is made up so you can try the app on an empty site. On your own projects, Ship Odds uses only work items your team actually finished.</Text>
    </SectionMessage>
  );
}

const trackColor = { green: 'color.text.success', amber: 'color.text.warning', red: 'color.text.danger', none: 'color.text.subtle' };

function TrackRecord({ t }) {
  if (!t) return null;
  return <Text size="small" weight={t.state === 'ok' ? 'semibold' : 'regular'} color={trackColor[t.band] || 'color.text.subtle'}>{t.text}</Text>;
}

function AsOfBanner({ asOf }) {
  if (!asOf) return null;
  return (
    <SectionMessage appearance="information" title={`As of ${nice(asOf)}`}>
      <Text>An administrator set this project's "Forecast as of" date for a retrospective. The history window, the start of the forecast and the due-date chances all use that date, not today.</Text>
    </SectionMessage>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [track, setTrack] = useState(null);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ removeItems: '', addItems: '', share: '', capacity: '' });
  const [applied, setApplied] = useState({});

  const load = async (whatIf = {}) => {
    setLoading(true);
    try {
      setData(await invoke('epic', { whatIf }));
    } catch (e) {
      setData({ ok: false, reason: 'ERROR', message: 'Ship Odds could not load. Refresh to try again.' });
    }
    setLoading(false);
  };
  useEffect(() => {
    load();
    invoke('trackRecord').then(setTrack).catch(() => setTrack(null));
  }, []);

  const run = () => {
    const w = {};
    if (form.removeItems) w.removeItems = Number(form.removeItems);
    if (form.addItems) w.addItems = Number(form.addItems);
    if (form.share) w.share = Number(form.share) / 100;
    if (form.capacity) w.capacity = Number(form.capacity) / 100;
    setApplied(w);
    load(w);
  };
  const reset = () => {
    setForm({ removeItems: '', addItems: '', share: '', capacity: '' });
    setApplied({});
    load();
  };

  if (!data) return <Spinner label="Running 10,000 simulations" />;
  if (!data.ok) {
    if (data.reason === 'NO_HISTORY') {
      return (
        <Stack space="space.100">
          <AsOfBanner asOf={data.asOf} />
          {data.source === 'demo' && <DemoBanner />}
          <SectionMessage appearance="information" title="Not enough history yet">
            <Text>No work items were finished in {data.epic?.projectKey} in the last {data.lookbackWeeks} weeks, so there is no throughput to forecast from. Ship Odds will start forecasting once the team finishes some work.</Text>
          </SectionMessage>
        </Stack>
      );
    }
    return <SectionMessage appearance="error" title="No forecast"><Text>{data.message || 'This issue cannot be forecast.'}</Text></SectionMessage>;
  }
  if (data.done) return <Text>All work items in this epic are done.</Text>;

  const a = data.assumptions;
  const whatIfOn = Object.keys(applied).length > 0;
  return (
    <Stack space="space.150">
      <AsOfBanner asOf={data.asOf} />
      {data.source === 'demo' && <DemoBanner />}
      <Box xcss={hero}>
        <Stack space="space.075">
          {a.due ? (
            <>
              <Inline space="space.100" alignBlock="baseline">
                <Box xcss={fixed}><Lozenge appearance={bandLook[data.band]} isBold>{bandWord[data.band]}</Lozenge></Box>
                <Text size="large" weight="bold">{pct(data.pOnTime)} chance by {nice(a.due)}</Text>
              </Inline>
              <Text color="color.text.subtle">{whatIfOn ? 'With your what-if changes. ' : ''}Due date from the epic. {plural(a.remaining, 'open item')}.</Text>
            </>
          ) : (
            <>
              <Text size="large" weight="bold">85% likely by {nice(data.dates[85])}</Text>
              <Text color="color.text.subtle">No due date on this epic. {plural(a.remaining, 'open item')}.</Text>
            </>
          )}
        </Stack>
      </Box>

      <Stack space="space.050">
        <Row label="50% likely by" value={nice(data.dates[50])} />
        <Row label="85% likely by" value={nice(data.dates[85])} />
        <Row label="95% likely by" value={nice(data.dates[95])} />
        <TrackRecord t={track} />
        <Text size="small" color="color.text.subtlest">From 10,000 simulated futures. The 50% date is a coin flip. The model's 85% date: check the Forecast check tab on the project's Ship Odds page for how well these dates held on your own history.</Text>
      </Stack>

      {data.curve?.length > 1 && (
        <LineChart data={data.curve.map((c) => ({ week: c.date.slice(5), chance: Math.round(c.p * 100) }))} xAccessor="week" yAccessor="chance" title="Chance of being done by" subtitle="Percent of simulated futures finished" height={220} />
      )}

      <Stack space="space.075">
        <Text weight="bold">What if...</Text>
        <Inline space="space.100" shouldWrap>
          <Stack space="space.0">
            <Label labelFor="rm">Cut items</Label>
            <Textfield id="rm" type="number" width={80} value={form.removeItems} onChange={(e) => setForm({ ...form, removeItems: e.target.value })} />
          </Stack>
          <Stack space="space.0">
            <Label labelFor="add">Add items</Label>
            <Textfield id="add" type="number" width={80} value={form.addItems} onChange={(e) => setForm({ ...form, addItems: e.target.value })} />
          </Stack>
          <Stack space="space.0">
            <Label labelFor="share">Team focus %</Label>
            <Textfield id="share" type="number" width={80} placeholder={String(Math.round(a.share * 100))} value={form.share} onChange={(e) => setForm({ ...form, share: e.target.value })} />
          </Stack>
          <Stack space="space.0">
            <Label labelFor="cap">Capacity %</Label>
            <Textfield id="cap" type="number" width={80} placeholder="100" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
          </Stack>
        </Inline>
        <ButtonGroup>
          <Button appearance="primary" onClick={run} isDisabled={loading}>Recalculate</Button>
          {whatIfOn && <Button onClick={reset} isDisabled={loading}>Back to the plan</Button>}
        </ButtonGroup>
        {loading && <Spinner size="small" label="Simulating" />}
      </Stack>

      <Stack space="space.050">
        <Text weight="bold">How this was worked out</Text>
        <Text size="small">10,000 simulated futures, each replaying random days from the {plural(data.completedInWindow, 'item')} the team finished in the last {data.lookbackWeeks} weeks (about {data.perWeek.toFixed(1)} a week){data.source === 'demo' ? ', synthetic for this demo' : ''}.</Text>
        <Text size="small">This epic gets {Math.round(a.share * 100)}% of that: {whatIfOn && applied.share != null ? 'your what-if' : a.shareBasis}.{a.capacity !== 1 ? ` Capacity set to ${Math.round(a.capacity * 100)}%.` : ''}{a.growthPerWeek > 0 ? ` Scope is growing by about ${a.growthPerWeek.toFixed(1)} items a week, and the simulation keeps adding them.` : ''}</Text>
        {data.notes.filter((n) => n.code !== 'SHARED_TEAM').map((n) => (
          <SectionMessage key={n.code} appearance={n.level === 'warn' ? 'warning' : 'information'}>
            <Text>{n.text}</Text>
          </SectionMessage>
        ))}
        {data.neverPct > 0.01 && <Text size="small" color="color.text.danger">In {pct(data.neverPct)} of simulated futures the work is not finished within two years.</Text>}
      </Stack>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
