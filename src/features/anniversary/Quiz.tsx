import { useState } from 'react';
import { View } from 'react-native';

import type { AdventureVisit } from '../../types/adventure';
import { type Answer, visit } from './api';
import {
  Button,
  Choice,
  Label,
  Meter,
  Note,
  Notice,
  Copy,
  Heading,
  styles,
  usePageTop,
} from './cards';
import { type Sync, usePending } from './usePending';

export function Quiz({
  sync,
  chapter,
  onContinue,
}: {
  sync: Sync;
  chapter: AdventureVisit;
  onContinue: () => void;
}) {
  const draft = usePending<Answer>(sync, 'answer', (answer) =>
    visit(sync.run, 'white-rock', { action: 'answer', answer })
  );
  const { questions = [], responses = {} } = chapter;
  const saved = questions.filter((q) => Object.prototype.hasOwnProperty.call(responses, q.id));
  const toTop = usePageTop();
  // Keep feedback on this question even when a new server snapshot arrives.
  const [id, select] = useState(() => saved.at(-1)?.id ?? questions[0]?.id);
  const current = questions.find((q) => q.id === id) ?? questions[0];
  const next = questions.find((q) => !Object.prototype.hasOwnProperty.call(responses, q.id));
  const answered = current && Object.prototype.hasOwnProperty.call(responses, current.id);
  const pending = draft.pending;
  const waiting = pending && questions.find((q) => q.id === pending.question);
  const choice = waiting?.options.find((o) => o.id === pending?.option);
  const resolved = pending && Object.prototype.hasOwnProperty.call(responses, pending.question);
  const conflict = !!pending && resolved && responses[pending.question] !== pending.option;
  if (!current) return null;
  const answer = responses[current.id];
  const number = questions.indexOf(current) + 1;
  const final = answered ? !next : number === questions.length;
  function advance() {
    if (!answered || draft.pending || draft.busy) return;
    toTop();
    if (next) select(next.id);
    else onContinue();
  }
  return (
    <>
      <View style={styles.group}>
        <Label>
          {answered
            ? saved.length + ' of ' + questions.length + ' answered'
            : 'Question ' + number + ' of ' + questions.length}
        </Label>
        <Meter total={questions.length} value={saved.length} />
      </View>
      {pending && !draft.busy ? (
        <Heading>{conflict ? 'Two different answers' : 'Answer pending'}</Heading>
      ) : null}
      {draft.error ? <Notice warning>{draft.error}</Notice> : null}
      {draft.loading && draft.error ? <Button title="Retry draft" onPress={draft.retry} /> : null}
      {pending && !draft.busy ? (
        <View style={styles.middle}>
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
              onPress={() => {
                select(pending.question);
                return draft.discard();
              }}
            />
          ) : (
            <Button
              variant="primary"
              icon="refresh"
              title="Retry answer"
              loading={draft.busy}
              onPress={() => {
                select(pending.question);
                return draft.submit(pending);
              }}
            />
          )}
        </View>
      ) : (
        <>
          <Heading>{current.text}</Heading>
          <View style={styles.quizBody}>
            <View style={styles.quizOptions}>
              {current.options.map((o) => {
                const chosen = answered && o.id === answer;
                const correct = answered && o.id === current.correct;
                return (
                  <Choice
                    key={o.id}
                    roomy
                    title={o.text}
                    saved={correct}
                    selected={chosen}
                    hint={
                      correct && current.correct
                        ? 'Correct answer'
                        : chosen
                          ? 'Your answer'
                          : undefined
                    }
                    disabled={draft.loading || draft.busy}
                    onPress={
                      answered
                        ? undefined
                        : () => draft.submit({ question: current.id, option: o.id })
                    }
                  />
                );
              })}
            </View>
            <View style={styles.quizNote}>
              {answered ? (
                <Note large label="What I remember">
                  {current.explanation}
                </Note>
              ) : !saved.length && number === 1 ? (
                <Note large>{chapter.message}</Note>
              ) : null}
            </View>
          </View>
          <Button
            title={final ? 'Continue' : 'Next question'}
            icon="arrow-right"
            variant="primary"
            disabled={!answered || draft.busy || draft.loading}
            loading={draft.busy}
            onPress={advance}
          />
        </>
      )}
    </>
  );
}
