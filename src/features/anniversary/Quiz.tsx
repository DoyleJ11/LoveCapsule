import { View } from 'react-native';

import type { AdventureVisit } from '../../types/adventure';
import { type Answer, visit } from './api';
import { Button, Choice, Label, Meter, Note, Notice, Copy, Heading, styles } from './cards';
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
  const conflict = !!pending && resolved && responses[pending.question] !== pending.option;
  return (
    <View style={styles.middle}>
      {pending ? <Heading>{conflict ? 'Two different answers' : 'Answer pending'}</Heading> : null}
      <Label>
        {current
          ? 'Question ' + (saved.length + 1) + ' of ' + questions.length
          : saved.length + ' of ' + questions.length + ' answered'}
      </Label>
      <Meter total={questions.length} value={saved.length} />
      {!pending &&
        saved.slice(-1).map((q) => (
          <View key={q.id} style={styles.group}>
            <Heading small>{q.text}</Heading>
            <Choice
              saved
              title={q.options.find((o) => o.id === responses[q.id])?.text ?? 'Saved'}
            />
            <Note label="What I remember">{q.explanation}</Note>
          </View>
        ))}
      {draft.error ? <Notice warning>{draft.error}</Notice> : null}
      {draft.loading && draft.error ? <Button title="Retry draft" onPress={draft.retry} /> : null}
      {pending ? (
        <View style={styles.group}>
          <Copy>{waiting?.text}</Copy>
          {conflict ? (
            <>
              <Copy muted>Saved answer</Copy>
              <Choice
                saved
                title={
                  waiting?.options.find((o) => o.id === responses[pending.question])?.text ??
                  'Saved'
                }
              />
            </>
          ) : null}
          <Copy muted>On this phone</Copy>
          <Choice selected title={choice?.text ?? 'Answer pending'} />
          {!conflict && !draft.error ? (
            <Notice>Saved on this phone. Waiting to sync your answer.</Notice>
          ) : null}
          {conflict ? (
            <Button
              title="Keep server answer and discard draft"
              disabled={draft.busy}
              onPress={draft.discard}
            />
          ) : (
            <Button
              variant="primary"
              icon="refresh"
              title="Retry answer"
              loading={draft.busy}
              onPress={() => draft.submit(pending)}
            />
          )}
        </View>
      ) : current && chapter.activity !== 'skipped' && chapter.activity !== 'completed' ? (
        <View style={styles.question}>
          <Heading small>{current.text}</Heading>
          {current.options.map((o) => (
            <Choice
              key={o.id}
              title={o.text}
              disabled={draft.loading || draft.busy}
              onPress={() => draft.submit({ question: current.id, option: o.id })}
            />
          ))}
        </View>
      ) : null}
      {current && !pending ? (
        <Copy muted>Your choice saves automatically. There’s no score.</Copy>
      ) : null}
    </View>
  );
}
