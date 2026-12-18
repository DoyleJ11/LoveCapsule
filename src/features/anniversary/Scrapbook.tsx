import { type ComponentProps } from 'react';
import { View } from 'react-native';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import type { AdventureChapter, AdventureVisit } from '../../types/adventure';
import {
  Card,
  Copy,
  Heading,
  styles,
  useColors,
  Display,
  Label,
  Row,
  Glyph,
  Notice,
} from './cards';
import { ordered, progress, titles } from './stops';

const pages: Record<
  AdventureChapter,
  { icon: ComponentProps<typeof FontAwesome>['name']; label: string }
> = {
  'white-rock': { icon: 'comments-o', label: 'Our little quiz' },
  'head-spa': { icon: 'leaf', label: 'A quiet moment' },
  granville: { icon: 'th-large', label: 'Four finds' },
  'art-gallery': { icon: 'picture-o', label: 'Through your eyes' },
  robson: { icon: 'camera-retro', label: 'Then & now' },
  dinner: { icon: 'heart', label: 'One last thing…' },
};

const format = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Vancouver',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

export function memoryTime(at: string) {
  return format.format(new Date(at)) + ' Vancouver';
}

export function Letter({ text, compact }: { text: string; compact: boolean }) {
  const manuscript = { fontSize: 18, lineHeight: 27 };
  const c = useColors();
  const paper = {
    backgroundColor: c.surface,
    padding: 22,
    borderRadius: 16,
    gap: compact ? 18 : 16,
  };
  const lines = text.split(/\n+/).filter((s) => s.trim());
  return (
    <View style={[compact ? styles.story : styles.middle, paper]}>
      {lines.map((line, i) =>
        lines.length > 1 && (i === 0 || (i === lines.length - 1 && line.length < 55)) ? (
          <Display key={i} accent={compact ? i === 0 : i !== 0}>
            {line}
          </Display>
        ) : (
          <Copy key={i} style={compact ? styles.personal : manuscript}>
            {line}
          </Copy>
        )
      )}
    </View>
  );
}
export function BookIndex({
  chapters,
  open,
  shared,
}: {
  chapters: Partial<Record<AdventureChapter, AdventureVisit>>;
  open: (id: AdventureChapter) => void;
  shared: boolean;
}) {
  const stops = ordered(chapters);
  const main = stops.filter(({ visit }) => !visit.bonus);
  const completed = main.filter(({ visit }) => visit.completion).length;

  const c = useColors();
  return (
    <>
      <View style={styles.group}>
        <Label>December 20, 2026 / Vancouver</Label>
        <Display size={38}>The memories we made</Display>
        <Label>
          {completed} of {main.length} chapters
        </Label>
        {shared ? <Notice>Shared memories · View only</Notice> : null}
      </View>
      <View style={styles.group}>
        {stops.map(({ id, visit: v }) => (
          <Row
            key={id}
            title={v.pageTitle ?? pages[id].label}
            subtitle={titles[id]}
            icon={pages[id].icon}
            art={
              <View style={[styles.circle, { backgroundColor: c.surface }]}>
                <Glyph name={pages[id].icon} />
              </View>
            }
            label={
              'Revisit ' +
              titles[id] +
              ', ' +
              progress(v) +
              (v.completion ? ', ' + memoryTime(v.completion.at) : '')
            }
            onPress={() => open(id)}
          />
        ))}
      </View>
    </>
  );
}
export function MemoryHeader({
  id,
  chapter: v,
  shared,
}: {
  id: AdventureChapter;
  chapter: AdventureVisit;
  shared: boolean;
}) {
  return (
    <View style={styles.group}>
      <Label>{v.pageTitle ?? pages[id].label}</Label>
      <Heading>{titles[id]}</Heading>
      {!v.message && !v.video ? (
        <View style={styles.middle}>
          <Heading small center>
            Room for one more
          </Heading>
          <Copy center>
            {shared ? 'No memory saved here yet.' : 'Visit this stop to start a memory.'}
          </Copy>
        </View>
      ) : null}
      {shared && v.video && !v.openedAt ? (
        <Notice>This video hasn’t been opened yet.</Notice>
      ) : null}
    </View>
  );
}
export function QuizMemory({ chapter, shared }: { chapter: AdventureVisit; shared: boolean }) {
  const colors = useColors();
  const saved = (chapter.questions ?? []).filter((q) =>
    Object.prototype.hasOwnProperty.call(chapter.responses ?? {}, q.id)
  );
  return (
    <Card>
      {!saved.length ? <Copy muted>No answers saved.</Copy> : null}
      {saved.map((q, i) => {
        const option = q.options.find((o) => o.id === chapter.responses?.[q.id]);
        return (
          <View
            key={q.id}
            style={[
              styles.question,
              i > 0 && [styles.questionDivider, { borderTopColor: colors.border }],
            ]}
          >
            <Copy style={styles.quizAnswer}>{q.text}</Copy>
            <Copy muted>
              {shared ? 'Saved choice' : 'Your choice'} · {option?.text ?? 'Answer unavailable'}
            </Copy>
            {q.explanation ? <Copy>{q.explanation}</Copy> : null}
          </View>
        );
      })}
    </Card>
  );
}
