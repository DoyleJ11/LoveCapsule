import { useState } from 'react';
import { View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { Button } from '../../components/Button';
import type { AdventureVisit } from '../../types/adventure';
import { type Answer, type Recovery, recover, visit } from './api';
import { Card, Copy, Heading, styles } from './cards';
import { type Sync, usePending } from './usePending';

export function Quiz({
  sync,
  chapter,
  book,
}: {
  sync: Sync;
  chapter: AdventureVisit;
  book: boolean;
}) {
  const draft = usePending<Answer>(sync, 'answer', (answer) =>
    visit(sync.run, { action: 'answer', answer })
  );
  const { questions = [], responses = {} } = chapter;
  const saved = questions.filter((q) => Object.prototype.hasOwnProperty.call(responses, q.id));
  const current = questions.find((q) => !Object.prototype.hasOwnProperty.call(responses, q.id));
  const pending = draft.pending;
  const waiting = pending && questions.find((q) => q.id === pending.question);
  const choice = waiting?.options.find((o) => o.id === pending?.option);
  const resolved = pending && Object.prototype.hasOwnProperty.call(responses, pending.question);
  return (
    <Card>
      <Heading>Our little quiz</Heading>
      <Copy muted>
        {chapter.activity === 'skipped' ? 'Skipped · ' : ''}
        {saved.length} of {questions.length} answered
      </Copy>
      {saved.map((q) => (
        <View key={q.id} style={styles.question}>
          <Copy>{q.text}</Copy>
          <Copy muted>Your choice · {q.options.find((o) => o.id === responses[q.id])?.text}</Copy>
          <Copy>{q.explanation}</Copy>
        </View>
      ))}
      {draft.error ? <Copy>{draft.error}</Copy> : null}
      {draft.loading && draft.error ? <Button title="Retry draft" onPress={draft.retry} /> : null}
      {pending ? (
        <View style={styles.group}>
          <Copy>{waiting?.text}</Copy>
          <Copy muted>On this phone · {choice?.text}</Copy>
          {resolved && responses[pending.question] !== pending.option ? (
            <Button
              title="Keep server answer and discard draft"
              disabled={draft.busy}
              onPress={draft.discard}
            />
          ) : (
            <Button
              title="Retry answer"
              loading={draft.busy}
              onPress={() => draft.submit(pending)}
            />
          )}
        </View>
      ) : current && !book ? (
        <View style={styles.question}>
          <Copy>{current.text}</Copy>
          {current.options.map((o) => (
            <Button
              key={o.id}
              title={o.text}
              disabled={draft.loading || draft.busy}
              onPress={() => draft.submit({ question: current.id, option: o.id })}
            />
          ))}
        </View>
      ) : null}
    </Card>
  );
}

const actions: Record<Recovery, string> = {
  location: 'Unlock White Rock',
  skip: 'Skip the quiz',
  reveal: 'Make video available',
};
export function RecoveryPanel({ sync, version }: { sync: Sync; version: number }) {
  const [expanded, setExpanded] = useState(false);
  const draft = usePending<{ action: Recovery; request: string }>(
    sync,
    'recovery',
    ({ action, request }) => recover(sync.run, action, request)
  );
  return (
    <Card>
      <Button
        title={expanded ? 'Hide preview controls' : 'Preview controls'}
        icon="wrench"
        onPress={() => setExpanded(!expanded)}
      />
      {expanded ? (
        <View style={styles.group}>
          <Copy muted>White Rock · Preview only · Version {version}</Copy>
          <Copy>
            Changes appear in every session of this preview. Answers and photos stay intact.
          </Copy>
          {draft.error ? <Copy>{draft.error}</Copy> : null}
          {draft.loading && draft.error ? (
            <Button title="Retry controls" onPress={draft.retry} />
          ) : null}
          {draft.receipt != null ? <Copy>Confirmed at version {draft.receipt}</Copy> : null}
          {draft.pending ? (
            <Button
              title={'Retry · ' + actions[draft.pending.action]}
              loading={draft.busy}
              onPress={() => draft.submit(draft.pending!)}
            />
          ) : (
            (Object.keys(actions) as Recovery[]).map((action) => (
              <Button
                key={action}
                title={actions[action]}
                disabled={draft.loading || draft.busy}
                onPress={() => draft.submit({ action, request: randomUUID() })}
              />
            ))
          )}
        </View>
      ) : null}
    </Card>
  );
}
