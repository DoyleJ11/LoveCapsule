import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { randomUUID } from 'expo-crypto';

import type {
  AdventureChapter,
  Dashboard,
  Discovery,
  RecoveryAction,
  Repair,
} from '../../types/adventure';
import { dashboard, recover, type Recovery } from './api';
import {
  Button,
  Copy,
  Heading,
  Label,
  Page,
  Notice,
  Status,
  Choice,
  Row,
  styles,
  Glyph,
} from './cards';
import { ordered, titles } from './stops';
import { usePending, type Sync } from './usePending';
import { useProgress } from './useProgress';
import { clearAdventureDrafts } from './drafts';

const labels: Record<RecoveryAction, string> = {
  location: 'Unlock location',
  skip: 'Skip activity',
  complete_activity: 'Complete activity without photo',
  complete: 'Complete chapter manually',
  repair: 'Repair progress',
  reveal: 'Reveal video',
  enable_now: 'Enable anniversary now',
  disable_gps: 'Disable ordinary GPS checks',
  finale: 'Unlock finale',
  unlock_all: 'Unlock all adventure videos',
  reset_preview: 'Reset preview',
};
const repairOptions: Repair[] = ['location', 'skip', 'complete_activity', 'complete'];
type Action = Omit<Recovery, 'request' | 'confirm'>;
function dinnerArrival(a: Action) {
  return a.chapter === 'dinner' && (a.action === 'location' || a.repair?.includes('location'));
}
function description(a: Action) {
  const chapter = a.chapter ? titles[a.chapter] + ' · ' : '';
  return (
    chapter + labels[a.action] + (a.repair ? ' · ' + a.repair.map((k) => labels[k]).join(', ') : '')
  );
}
function warning(a: Action) {
  if (dinnerArrival(a))
    return 'This records an accepted manual dinner arrival and unlocks the finale now.';
  switch (a.action) {
    case 'unlock_all':
      return 'This grants every adventure video, including the finale, early. Diary entries stay sealed. Answers, photos and completion stay intact.';
    case 'enable_now':
      return 'This bypasses the release date for this session. Dinner still needs arrival, time or its own override.';
    case 'disable_gps':
      return 'Ordinary stops can check in without GPS. Dinner arrival still needs a location check or an explicit manual confirmation.';
    case 'finale':
      return 'This makes the finale available before dinner arrival or 8:15 PM.';
    case 'reset_preview':
      return 'This retires only this preview and its memories. A new rehearsal starts with empty progress. Live progress is unchanged.';
    case 'reveal':
      return 'This makes the video available immediately, even without arrival or activity.';
    case 'complete':
      return 'Only chapter completion changes. This does not mark arrival or open a video.';
    default:
      return 'Existing answers and photos stay intact. Finishing or skipping an activity at an unlocked stop can make its video available.';
  }
}

type Props = { owner: string; run: Discovery; onReset: () => void };
export function Organizer({ owner, run, onReset }: Props) {
  const load = useCallback((signal: AbortSignal) => dashboard(run, signal), [run]);
  const { status, offline, locked, lastSync, refresh, deny } = useProgress(load);
  if (!status)
    return (
      <Page
        title="Recovery"
        refresh={() => refresh()}
        left={{ title: 'Sessions', icon: 'chevron-left', onPress: onReset }}
      >
        <View style={styles.middle}>
          <Heading center>
            {locked
              ? 'Access is no longer available.'
              : offline
                ? 'Reconnect and retry.'
                : 'Checking organizer access…'}
          </Heading>
          {offline ? <Button title="Retry connection" onPress={() => refresh()} /> : null}
        </View>
      </Page>
    );
  return (
    <Actions
      status={status}
      offline={offline}
      onReset={onReset}
      lastSync={lastSync}
      sync={{
        run,
        refresh,
        deny,
        scope: [run.mode, owner, status.event, run.run, 'controls'].join('.'),
      }}
    />
  );
}
function Actions({
  status,
  lastSync,
  sync,
  offline,
  onReset,
}: {
  status: Dashboard;
  lastSync?: Date;
  sync: Sync;
  offline: boolean;
  onReset: () => void;
}) {
  const [selected, select] = useState<AdventureChapter>();
  const [repair, setRepair] = useState<Repair[]>();
  const [proposal, review] = useState<Action & { version: number }>();
  const [session, setSession] = useState(false);
  const [overview, setOverview] = useState(false);
  const [result, setResult] = useState<Action>();
  const [ack, setAck] = useState<number>();
  function propose(action?: Action) {
    review(action ? { ...action, version: status.version } : undefined);
  }
  function home() {
    select(undefined);
    setSession(false);
    setRepair(undefined);
    review(undefined);
    setOverview(true);
    setAck(draft.receipt);
  }

  const { run } = sync;
  const preview = run.mode === 'preview';
  const draft = usePending<Recovery>(sync, 'recovery', async (intent) => {
    const result = await recover(run, intent);
    if (result.changes.newPreview && preview) {
      const [, user, pair] = sync.scope.split('.');
      await clearAdventureDrafts(user, pair, run.run);
      onReset();
    }
    return result;
  });
  const disabled = draft.loading || draft.busy || !!draft.pending || offline;
  const stops = ordered(status.chapters);
  function toggle(axis: Repair) {
    const axes = repair ?? [];
    setRepair(
      axes.includes(axis)
        ? axes.filter((x) => x !== axis)
        : [
            ...axes.filter(
              (x) =>
                !(axis === 'skip' && x === 'complete_activity') &&
                !(axis === 'complete_activity' && x === 'skip')
            ),
            axis,
          ]
    );
  }
  function actionButton(action: RecoveryAction, chapter?: AdventureChapter) {
    return (
      <Button
        key={action}
        icon={
          action === 'unlock_all'
            ? 'exclamation-triangle'
            : action === 'reset_preview'
              ? 'refresh'
              : undefined
        }
        variant={
          ['unlock_all', 'reset_preview', 'enable_now'].includes(action)
            ? 'destructive'
            : 'secondary'
        }
        title={labels[action]}
        disabled={disabled}
        onPress={() => propose({ action, chapter })}
      />
    );
  }

  const active = selected && status.chapters[selected];
  const total = stops.reduce((n, s) => n + s.visit.pending, 0);
  const release = status.available
    ? status.dateBypass
      ? 'Release date bypassed'
      : 'Released'
    : 'Before release';
  const summary = (
    <Copy muted>
      {release} · {status.gpsBypass ? 'Ordinary GPS bypassed' : 'Location checks on'} ·{' '}
      {status.beganAt ? 'Started' : 'Awaiting Begin'} · Version {status.version} · Last confirmed{' '}
      {lastSync?.toLocaleTimeString()}
    </Copy>
  );
  const log = (
    <View style={styles.group}>
      <Heading small>Recent confirmations</Heading>
      {status.recent.length ? (
        status.recent.map((row, i) => (
          <View key={i}>
            <Copy>
              {description({
                action: row.action,
                chapter: row.chapter ?? undefined,
              })}
            </Copy>
            <Copy muted>
              {new Date(row.at).toLocaleTimeString()} · Version {row.version} ·{' '}
              {Object.keys(
                row.chapter ? (row.changes[row.chapter] ?? row.changes) : row.changes
              ).join(', ') || 'No changes'}
            </Copy>
          </View>
        ))
      ) : (
        <Copy muted>No organizer actions yet.</Copy>
      )}
    </View>
  );
  const receipt = draft.receipt !== undefined && draft.receipt !== ack;
  const before = !status.available;
  const previewStart = preview && !overview && !session && !selected;
  const cancel = () => {
    if (proposal) review(undefined);
    else if (repair) setRepair(undefined);
    else if (session || selected || receipt) home();
    else if (preview && overview) setOverview(false);
    else onReset();
  };
  const changed = proposal && proposal.version !== status.version;
  const stage = offline
    ? 'offline'
    : draft.pending
      ? 'pending'
      : receipt
        ? 'receipt'
        : proposal
          ? 'review'
          : before
            ? 'locked'
            : session
              ? 'session'
              : repair
                ? 'repair'
                : active
                  ? 'stop'
                  : previewStart
                    ? 'preview'
                    : 'overview';
  return (
    <Page
      title={proposal ? 'Review' : preview ? 'Controls' : 'Recovery'}
      resetKey={stage}
      left={{
        title: proposal || session || active || receipt ? 'Back' : 'Sessions',
        icon: 'chevron-left',
        onPress: cancel,
      }}
      refresh={() => sync.refresh()}
    >
      <View style={styles.nav}>
        <Status icon={preview ? 'eye' : 'shield'} good={preview} warning={!preview}>
          {preview ? 'PREVIEW' : 'LIVE'}
        </Status>
        <Copy muted>
          {preview ? 'Rehearsal' : status.participant} · {run.run.slice(0, 8)}
        </Copy>
      </View>
      {draft.error ? <Notice warning>{draft.error}</Notice> : null}
      {draft.loading && draft.error ? (
        <Button title="Retry local request" onPress={draft.retry} />
      ) : null}
      {offline ? (
        <>
          <View style={styles.middle}>
            <Label>Last confirmed / v{status.version}</Label>
            <Heading>Reconnecting</Heading>
            {summary}
            <Notice>
              Offline. Recovery actions are paused. {total} pending photo uploads at last check.
            </Notice>
          </View>
          <Button
            title="Retry connection"
            icon="refresh"
            onPress={() => sync.refresh()}
            variant="primary"
          />
        </>
      ) : draft.pending ? (
        <>
          <View style={styles.middle}>
            <Heading>{draft.busy ? 'Sending request' : 'Change unconfirmed'}</Heading>
            <Copy>{description(draft.pending)}</Copy>
            <Notice>
              {draft.busy
                ? 'Other recovery actions are paused while this request is pending.'
                : 'Check recent confirmations before retrying. Stopping retries won’t undo a change that already reached the server.'}
            </Notice>
            {log}
          </View>
          <Button
            title={draft.busy ? 'Waiting for confirmation' : 'Retry unconfirmed action'}
            icon="refresh"
            variant="primary"
            disabled={draft.loading || (before && draft.pending.action !== 'enable_now')}
            loading={draft.busy}
            onPress={() => {
              setResult(draft.pending);
              void draft.submit(draft.pending!);
            }}
          />
          {!draft.busy ? <Button quiet title="Stop retrying" onPress={draft.discard} /> : null}
        </>
      ) : receipt ? (
        <>
          <View style={styles.middle}>
            <View style={styles.centered}>
              <Glyph name="check-circle" size={36} />
            </View>
            <Heading center>{result ? description(result) : 'Action confirmed'}</Heading>
            <Notice good>Confirmed at version {draft.receipt}</Notice>
            {log}
          </View>
          <Button variant="primary" title="Return to stops" onPress={home} />
        </>
      ) : proposal ? (
        <>
          <View style={styles.middle}>
            <View style={styles.centered}>
              <Glyph name="exclamation-triangle" size={36} />
            </View>
            <Heading center>
              {changed
                ? 'Progress changed'
                : dinnerArrival(proposal)
                  ? 'Confirm dinner arrival?'
                  : labels[proposal.action] + '?'}
            </Heading>
            {proposal.chapter ? <Copy center>{titles[proposal.chapter]}</Copy> : null}
            {proposal.repair?.map((axis) => (
              <Choice key={axis} title={labels[axis]} selected />
            ))}
            <Notice warning={!!changed}>
              {changed
                ? 'Review the latest progress before making another change.'
                : warning(proposal)}
            </Notice>
          </View>
          {changed ? (
            <Button title="Review latest progress" onPress={home} />
          ) : (
            <Button
              title={
                dinnerArrival(proposal)
                  ? 'Confirm dinner arrival'
                  : 'Confirm · ' + labels[proposal.action]
              }
              variant="destructive"
              disabled={disabled}
              onPress={() => {
                const { version, ...action } = proposal;
                if (version !== status.version) return;
                const intent = {
                  ...action,
                  confirm: true,
                  request: randomUUID(),
                };
                setResult(action);
                review(undefined);
                setRepair(undefined);
                void draft.submit(intent);
              }}
            />
          )}
          <Button quiet title="Cancel" onPress={cancel} />
        </>
      ) : before ? (
        <>
          <View style={styles.middle}>
            <Label>Dec 20 · Event {status.event.slice(0, 8)}</Label>
            <Heading>Before release</Heading>
            <Copy>
              The adventure is hidden until midnight in Vancouver. Arrival, video and finale
              controls aren’t available yet.
            </Copy>
            <Notice>
              Enabling this session does not record dinner arrival or grant the finale.
            </Notice>
          </View>
          {actionButton('enable_now')}
          <Button quiet title="Back to sessions" onPress={onReset} />
        </>
      ) : session ? (
        <>
          <View style={styles.group}>
            <Heading>Session controls</Heading>
            {summary}
            <Copy muted>{total} pending photo uploads</Copy>
          </View>
          <View style={styles.group}>
            {!status.gpsBypass ? actionButton('disable_gps') : null}
            {status.chapters.dinner && !status.chapters.dinner.video
              ? actionButton('finale', 'dinner')
              : null}
            {actionButton('unlock_all')}
          </View>
          <Copy muted>
            Disabling location checks never counts as dinner arrival. Diary reveals stay separate.
          </Copy>
          {log}
          <Button quiet title="Back to all stops" onPress={home} />
        </>
      ) : selected && active ? (
        <>
          <View style={styles.group}>
            <Label>
              Stop {active.order} / {titles[selected]}
            </Label>
            <Heading>{repair ? 'Repair progress' : 'Manage stop'}</Heading>
            <Copy muted>
              {active.location ? 'Arrived' : 'Arrival pending'} ·{' '}
              {active.activity.replaceAll('_', ' ')} ·{' '}
              {active.completion ? 'Completed' : 'Unfinished'}
            </Copy>
            <Copy muted>
              {active.mediaReady === null
                ? 'No video'
                : (active.mediaReady ? 'Media ready' : 'Media missing') +
                  ' · ' +
                  (active.opened ? 'Opened' : active.video ? 'Available' : 'Locked')}{' '}
              · {active.pending} uploads pending
            </Copy>
          </View>
          {repair ? (
            <>
              <Copy>Choose only the progress to restore.</Copy>
              <View style={styles.group}>
                {repairOptions.map((axis) => (
                  <Choice
                    key={axis}
                    title={labels[axis]}
                    selected={repair.includes(axis)}
                    onPress={() => toggle(axis)}
                  />
                ))}
              </View>
              <Notice>
                Finishing an activity at an unlocked stop can make the video available.
              </Notice>
              <Button
                variant="primary"
                icon="wrench"
                title="Review repair"
                disabled={!repair.length || disabled}
                onPress={() => propose({ action: 'repair', chapter: selected, repair })}
              />
              <Button quiet title="Cancel repair" onPress={cancel} />
            </>
          ) : (
            <>
              <View style={styles.group}>
                {!active.location ? actionButton('location', selected) : null}
                {active.activity !== 'completed' && active.activity !== 'skipped' ? (
                  <>
                    {actionButton('skip', selected)}
                    {actionButton('complete_activity', selected)}
                  </>
                ) : null}
                {selected !== 'head-spa' && !active.video
                  ? actionButton(selected === 'dinner' ? 'finale' : 'reveal', selected)
                  : null}
                {!active.completion ? actionButton('complete', selected) : null}
              </View>
              <Button
                title="Repair progress"
                icon="wrench"
                disabled={disabled}
                onPress={() => setRepair([])}
              />
              <Copy muted>
                Review each change before it reaches {preview ? 'your rehearsal' : 'your partner'}.
                Photos and answers stay intact.
              </Copy>
            </>
          )}
        </>
      ) : (
        <>
          <View style={styles.group}>
            <Heading>{preview ? 'Preview controls' : 'Live recovery'}</Heading>
            <Copy muted>
              Dec 20 · Event {status.event.slice(0, 8)} · Revision {status.revision}
            </Copy>
            {summary}
          </View>
          {previewStart ? (
            <>
              <Notice>Only this rehearsal changes. Live progress stays intact.</Notice>
              <Button title="Manage stops" onPress={() => setOverview(true)} />
            </>
          ) : (
            <View style={styles.group}>
              {stops.map(({ id, visit: v }) => (
                <Row
                  key={id}
                  title={titles[id]}
                  label={'Manage ' + titles[id]}
                  icon={
                    v.completion
                      ? 'check'
                      : id === 'dinner'
                        ? 'lock'
                        : id === 'head-spa'
                          ? 'leaf'
                          : 'map-marker'
                  }
                  good={v.completion}
                  subtitle={
                    (v.completion ? 'Done' : v.location ? 'Arrived' : 'Arrival pending') +
                    ' · ' +
                    (v.pending
                      ? v.pending + ' pending'
                      : v.opened
                        ? 'Video opened'
                        : v.video
                          ? 'Video ready'
                          : v.mediaReady === null
                            ? 'No video'
                            : 'Video locked')
                  }
                  onPress={() => select(id)}
                />
              ))}
            </View>
          )}
          <Button icon="wrench" title="Session controls" onPress={() => setSession(true)} />
          {previewStart ? (
            <>
              <Heading small>Start another rehearsal</Heading>
              <Copy muted>
                Resetting retires this preview and its memories. You’ll review the reset first.
              </Copy>
              {actionButton('reset_preview')}
            </>
          ) : null}
        </>
      )}
    </Page>
  );
}
