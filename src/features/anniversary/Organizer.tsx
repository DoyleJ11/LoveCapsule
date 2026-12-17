import { useCallback, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { Button } from '../../components/Button';
import type {
  AdventureChapter,
  Dashboard,
  Discovery,
  RecoveryAction,
  Repair,
} from '../../types/adventure';
import { dashboard, recover, type Recovery } from './api';
import { Card, Copy, Heading, styles, useColors } from './cards';
import { ordered, titles } from './stops';
import { usePending, type Sync } from './usePending';
import { useProgress } from './useProgress';
import { clearAdventureDrafts } from './drafts';

const labels: Record<RecoveryAction, string> = {
  location: 'Unlock location',
  skip: 'Skip activity',
  complete_activity: 'Complete activity without photo',
  complete: 'Mark chapter complete',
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
  const colors = useColors();
  const load = useCallback((signal: AbortSignal) => dashboard(run, signal), [run]);
  const { status, offline, locked, lastSync, refresh, deny } = useProgress(load);
  const live = run.mode === 'live';
  const identity = (live ? 'LIVE' : 'PREVIEW') + ' · ' + run.run.slice(0, 8);
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.content}
      stickyHeaderIndices={[0]}
    >
      <View style={{ backgroundColor: colors.background }}>
        <View style={styles.nav}>
          <Text style={[styles.eyebrow, { color: live ? colors.destructiveAction : colors.text }]}>
            {identity}
          </Text>
          <Button compact title="Refresh" icon="refresh" onPress={() => refresh()} />
        </View>
      </View>
      {offline ? (
        <Copy>Offline or unable to refresh. Check the last confirmation before retrying.</Copy>
      ) : null}
      {status ? (
        <>
          <Heading>{live ? 'Live recovery' : 'Preview controls'}</Heading>
          <Copy>
            Dec 20, 2026 · Event {status.event.slice(0, 8)} · Revision {status.revision}
          </Copy>
          <Copy>
            {live
              ? 'Participant · ' + status.participant
              : 'Only this rehearsal changes. Live progress stays intact.'}
          </Copy>
          <Copy muted>
            Version {status.version} · {status.beganAt ? 'Started' : 'Awaiting Begin'} · Last
            confirmed {lastSync?.toLocaleTimeString()}
          </Copy>
          <Actions
            status={status}
            offline={offline}
            onReset={onReset}
            sync={{
              run,
              refresh,
              deny,
              scope: [run.mode, owner, status.event, run.run, 'controls'].join('.'),
            }}
          />
        </>
      ) : (
        <Copy>
          {locked
            ? 'Access is no longer available.'
            : offline
              ? 'Reconnect and retry.'
              : 'Checking organizer access…'}
        </Copy>
      )}
    </ScrollView>
  );
}

function Actions({
  status,
  sync,
  offline,
  onReset,
}: {
  status: Dashboard;
  sync: Sync;
  offline: boolean;
  onReset: () => void;
}) {
  const [selected, select] = useState<AdventureChapter>();
  const [repair, setRepair] = useState<Repair[]>();
  const [proposal, propose] = useState<Action>();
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
        title={labels[action]}
        disabled={disabled}
        onPress={() => propose({ action, chapter })}
      />
    );
  }
  const target =
    (preview ? 'PREVIEW' : 'LIVE · ' + status.participant) + ' · ' + run.run.slice(0, 8);
  const decision = proposal ? (
    <Card>
      <Heading>{description(proposal)}</Heading>
      <Copy>{target}</Copy>
      <Copy>{warning(proposal)}</Copy>
      <Button
        title={
          dinnerArrival(proposal)
            ? 'Confirm dinner arrival'
            : 'Confirm · ' + labels[proposal.action]
        }
        variant="destructive"
        disabled={disabled}
        onPress={() => {
          const intent = { ...proposal, confirm: true, request: randomUUID() };
          propose(undefined);
          setRepair(undefined);
          void draft.submit(intent);
        }}
      />
      <Button title="Cancel" onPress={() => propose(undefined)} />
    </Card>
  ) : null;
  return (
    <>
      <Card>
        <Heading>Session status</Heading>
        <Copy>
          {status.available
            ? status.dateBypass
              ? 'Release date bypassed'
              : 'Released'
            : 'Before release'}{' '}
          · {status.gpsBypass ? 'Ordinary GPS bypassed' : 'Location checks on'}
        </Copy>
        <Copy>{stops.reduce((n, s) => n + s.visit.pending, 0)} pending photo uploads</Copy>
        {draft.error ? <Copy>{draft.error}</Copy> : null}
        {draft.loading && draft.error ? (
          <Button title="Retry local request" onPress={draft.retry} />
        ) : null}
        {draft.pending ? (
          <>
            <Copy>
              {description(draft.pending)} · {target}
            </Copy>
            <Button
              title="Retry unconfirmed action"
              disabled={
                draft.loading || (!status.available && draft.pending.action !== 'enable_now')
              }
              loading={draft.busy}
              onPress={() => draft.submit(draft.pending!)}
            />
            {!draft.busy ? <Button title="Stop retrying" onPress={draft.discard} /> : null}
          </>
        ) : null}
        {draft.receipt !== undefined ? <Copy>Confirmed at version {draft.receipt}</Copy> : null}
        {!status.available ? actionButton('enable_now') : null}
      </Card>
      {decision}
      {!proposal && status.available ? (
        <>
          <Heading>Stops</Heading>
          {stops.map(({ id, visit }) => (
            <Card key={id}>
              <Heading>
                {visit.order} · {titles[id]}
              </Heading>
              <Copy>
                {visit.location ? 'Arrived' : 'Arrival pending'} ·{' '}
                {visit.activity.replaceAll('_', ' ')} ·{' '}
                {visit.completion ? 'Completed' : 'Unfinished'}
              </Copy>
              <Copy muted>
                {visit.mediaReady === null
                  ? 'No video'
                  : (visit.mediaReady ? 'Media ready' : 'Media missing') +
                    ' · ' +
                    (visit.opened ? 'Opened' : visit.video ? 'Available' : 'Locked')}{' '}
                · {visit.pending} uploads pending
              </Copy>
              <Button
                title={selected === id ? 'Close actions' : 'Manage ' + titles[id]}
                onPress={() => {
                  select(selected === id ? undefined : id);
                  setRepair(undefined);
                }}
              />
              {selected === id ? (
                <View style={styles.group}>
                  {!visit.location ? actionButton('location', id) : null}
                  {visit.activity !== 'completed' && visit.activity !== 'skipped' ? (
                    <>
                      {actionButton('skip', id)}
                      {actionButton('complete_activity', id)}
                    </>
                  ) : null}
                  {id !== 'head-spa' && !visit.video
                    ? actionButton(id === 'dinner' ? 'finale' : 'reveal', id)
                    : null}
                  {!visit.completion ? actionButton('complete', id) : null}
                  <Button
                    title={repair ? 'Cancel repair' : 'Repair progress'}
                    disabled={disabled}
                    onPress={() => setRepair(repair ? undefined : [])}
                  />
                  {repair ? (
                    <>
                      <Copy>Choose only the progress to restore.</Copy>
                      {repairOptions.map((axis) => (
                        <Button
                          key={axis}
                          title={labels[axis]}
                          icon={repair.includes(axis) ? 'check-square-o' : 'square-o'}
                          accessibilityState={{ selected: repair.includes(axis) }}
                          onPress={() => toggle(axis)}
                        />
                      ))}
                      <Button
                        title="Review repair"
                        disabled={!repair.length || disabled}
                        onPress={() => propose({ action: 'repair', chapter: id, repair })}
                      />
                    </>
                  ) : null}
                </View>
              ) : null}
            </Card>
          ))}
          <Card>
            <Heading>Session controls</Heading>
            {!status.gpsBypass ? actionButton('disable_gps') : null}
            {status.chapters.dinner && !status.chapters.dinner.video
              ? actionButton('finale', 'dinner')
              : null}
            {actionButton('unlock_all')}
            {preview ? actionButton('reset_preview') : null}
          </Card>
        </>
      ) : null}
      <Card>
        <Heading>Recent confirmations</Heading>
        {status.recent.length ? (
          status.recent.map((row, index) => {
            const changes = row.chapter ? row.changes[row.chapter] : undefined;
            const keys = Object.keys(changes ?? row.changes);
            return (
              <View key={index}>
                <Copy>
                  {description({ action: row.action, chapter: row.chapter ?? undefined })}
                </Copy>
                <Copy muted>
                  {new Date(row.at).toLocaleTimeString()} · Version {row.version} ·{' '}
                  {keys.join(', ') || 'No changes'}
                </Copy>
              </View>
            );
          })
        ) : (
          <Copy muted>No organizer actions yet.</Copy>
        )}
      </Card>
    </>
  );
}
