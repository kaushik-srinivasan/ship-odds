// Admin page: forecast settings and the one-click demo project.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Button, ButtonGroup, Heading, Inline, Label, Link, List, ListItem, SectionMessage, Spinner, Stack, Text, Textfield } from '@forge/react';
import { invoke } from '@forge/bridge';

function App() {
  const [state, setState] = useState(null);
  const [weeks, setWeeks] = useState('');
  const [asOfKey, setAsOfKey] = useState('');
  const [asOfDate, setAsOfDate] = useState('');
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [progress, setProgress] = useState([]);

  const refresh = async () => {
    const s = await invoke('state');
    setState(s);
    setWeeks(String(s.settings.lookbackWeeks));
  };
  useEffect(() => {
    refresh();
  }, []);

  // Demo setup runs as a series of short steps; show progress as they complete.
  const runSteps = async (done) => {
    let st = {};
    for (let i = 0; i < 60; i += 1) {
      let r;
      try {
        r = await invoke('demoStep', { state: st });
      } catch (e) {
        r = { ok: false, message: 'A step did not finish. Click the button again; setup continues safely.' };
      }
      if (!r.ok) return setMsg({ tone: 'error', title: 'That did not work', lines: [...(st.log || []), r.message] });
      st = r.state;
      setProgress(st.log);
      if (st.done) return setMsg({ tone: 'success', title: done, lines: st.log });
    }
    return setMsg({ tone: 'warning', title: 'Still working', lines: ['Click the button again to continue.'] });
  };

  const act = async (name, payload, done) => {
    setBusy(name);
    setMsg(null);
    setProgress([]);
    if (name === 'seedDemo') {
      await runSteps(done);
    } else {
      let r;
      try {
        r = await invoke(name, payload);
      } catch (e) {
        r = { ok: false, message: 'The request failed. Refresh the page and try again.' };
      }
      setMsg(r.ok ? { tone: 'success', title: done, lines: r.log || [] } : { tone: 'error', title: 'That did not work', lines: [r.message] });
    }
    await refresh();
    setBusy(null);
    setProgress([]);
  };

  if (!state) return <Spinner />;
  if (!state.admin) return <SectionMessage appearance="warning"><Text>Only Jira administrators can change Ship Odds settings.</Text></SectionMessage>;

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Text>Probabilistic delivery forecasts from your team's own history. Open any epic to see its chance of making the due date, or open a project's "Ship Odds" page for every epic at once. Ship Odds runs entirely on Atlassian: no data leaves your site and it stores no personal data.</Text>
      </Stack>

      {msg && (
        <SectionMessage appearance={msg.tone} title={msg.title}>
          {msg.lines.map((l) => <Text key={l}>{l}</Text>)}
        </SectionMessage>
      )}

      <Stack space="space.100">
        <Heading size="medium">Try it in one click</Heading>
        <Text>Creates the project {state.demo?.projectKey || 'SHIPDEMO'} with four epics and 73 open work items for a fictional payments team.</Text>
        <SectionMessage appearance="warning" title="The demo's past throughput is synthetic">
          <Text>Jira does not allow backdating when work was finished, so a new project has no history. The demo project uses made-up history (about 12 weeks), labelled as synthetic on every screen. Your other projects always use real data. The demo's due dates move forward daily so the example stays the same.</Text>
        </SectionMessage>
        {state.demo ? (
          <Stack space="space.100">
            <Text>Demo project created on {state.demo.seededOn}. Try:</Text>
            <List type="unordered">
              <ListItem><Link href={`/browse/${state.demo.epicKeys.vault}`}>{`${state.demo.epicKeys.vault} Card vault migration`}</Link>: the forecast panel on the right, then the what-if.</ListItem>
              <ListItem><Link href={`/jira/software/c/projects/${state.demo.projectKey}/issues`}>{`${state.demo.projectKey} project`}</Link>, then "Ship Odds" in the project sidebar.</ListItem>
            </List>
            <ButtonGroup>
              <Button onClick={() => act('seedDemo', {}, 'Demo project rebuilt')} isDisabled={!!busy}>Rebuild demo</Button>
              <Button appearance="danger" onClick={() => act('removeDemo', {}, 'Demo project deleted')} isDisabled={!!busy}>Remove demo project</Button>
            </ButtonGroup>
          </Stack>
        ) : (
          <Inline>
            <Button appearance="primary" onClick={() => act('seedDemo', {}, 'Demo project ready')} isDisabled={!!busy}>Create the demo project</Button>
          </Inline>
        )}
        {busy && (
          <Inline space="space.100" alignBlock="center">
            <Spinner label="Working" />
            <Text>{busy === 'removeDemo' ? 'Deleting the demo project...' : `Building the demo project${progress.length ? `: ${progress[progress.length - 1]}` : '...'}`}</Text>
          </Inline>
        )}
      </Stack>

      <Stack space="space.100">
        <Heading size="medium">Forecast settings</Heading>
        <Label labelFor="weeks">History to learn from (weeks, 4 to 52)</Label>
        <Inline space="space.100" alignBlock="center">
          <Textfield id="weeks" type="number" width={100} value={weeks} onChange={(e) => setWeeks(e.target.value)} />
          <Button onClick={() => act('saveSettings', { lookbackWeeks: weeks }, 'Settings saved')} isDisabled={!!busy}>Save</Button>
        </Inline>
        <Text size="small" color="color.text.subtle">Shorter windows react faster to change. Longer windows are steadier. 12 weeks suits most teams.</Text>
      </Stack>

      <Stack space="space.100">
        <Heading size="medium">Forecast as of (per project, optional)</Heading>
        <Text size="small" color="color.text.subtle">For retrospectives on archived or imported history. Leave the date blank to forecast from today. When a date is set, every Ship Odds screen for that project says "As of" the date, and the history window, the forecast start and the due-date chances all use it.</Text>
        <Inline space="space.100" alignBlock="end" shouldWrap>
          <Stack space="space.0">
            <Label labelFor="asofkey">Project key</Label>
            <Textfield id="asofkey" width={120} placeholder="PAY" value={asOfKey} onChange={(e) => setAsOfKey(e.target.value)} />
          </Stack>
          <Stack space="space.0">
            <Label labelFor="asofdate">Forecast as of (YYYY-MM-DD)</Label>
            <Textfield id="asofdate" width={160} placeholder="blank = today" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
          </Stack>
          <Button onClick={() => act('saveAsOf', { projectKey: asOfKey, date: asOfDate }, asOfDate ? 'As-of date saved' : 'As-of date cleared')} isDisabled={!!busy}>Save</Button>
        </Inline>
        {Object.keys(state.asOf || {}).length > 0 && (
          <List type="unordered">
            {Object.entries(state.asOf).map(([k, d]) => <ListItem key={k}>{`${k}: as of ${d}`}</ListItem>)}
          </List>
        )}
      </Stack>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
