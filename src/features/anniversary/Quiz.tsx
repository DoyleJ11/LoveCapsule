import { View } from 'react-native';
import { Button } from '../../components/Button';
import type { AdventureVisit } from '../../types/adventure';
import { type Answer, visit } from './api';
import { Card, Copy, Heading, styles } from './cards';
import { type Sync, usePending } from './usePending';

export function Quiz({ sync, chapter }: { sync: Sync; chapter: AdventureVisit }) {
  const draft = usePending<Answer>(sync, 'answer', (answer) =>
    visit(sync.run, 'white-rock', { action: 'answer', answer })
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
      ) : current && chapter.activity !== 'skipped' && chapter.activity !== 'completed' ? (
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
