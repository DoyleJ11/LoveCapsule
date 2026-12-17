import { type ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import type { AdventureChapter, AdventureVisit } from '../../types/adventure';
import { Card, Copy, Heading, styles, useColors } from './cards';
import { ordered, progress, titles } from './stops';

const pages: Record<
  AdventureChapter,
  { icon: ComponentProps<typeof FontAwesome>['name']; label: string }
> = {
  'white-rock': { icon: 'comments-o', label: 'Our quiz' },
  'head-spa': { icon: 'leaf', label: 'A quiet moment' },
  granville: { icon: 'th-large', label: 'Photo hunt' },
  'art-gallery': { icon: 'picture-o', label: 'Gallery memory' },
  robson: { icon: 'camera-retro', label: 'At the rink' },
  dinner: { icon: 'heart', label: 'Our finale' },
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

const layout = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  badge: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, gap: 5 },
  link: { fontWeight: '600' },
  note: { paddingLeft: 14, borderLeftWidth: 3, gap: 6 },
});

function PageLabel({ id, chapter }: { id: AdventureChapter; chapter: AdventureVisit }) {
  const colors = useColors();
  const finale = id === 'dinner';
  return (
    <View style={layout.row}>
      <View
        style={[
          layout.badge,
          { backgroundColor: finale ? colors.primaryAction : colors.surfaceSecondary },
        ]}
      >
        <FontAwesome
          name={pages[id].icon}
          size={19}
          color={finale ? colors.onAction : colors.primaryAction}
        />
      </View>
      <View style={layout.body}>
        <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>
          {chapter.bonus ? 'BONUS' : 'CHAPTER ' + chapter.order} · {pages[id].label}
        </Text>
        <Heading>{titles[id]}</Heading>
      </View>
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
  const bonus = stops.some(({ visit }) => visit.bonus && visit.completion);
  const colors = useColors();
  return (
    <>
      <Heading>Our scrapbook</Heading>
      <Copy>
        {completed} of {main.length} main stops complete{bonus ? ' · Bonus memory added' : ''}
      </Copy>
      <Copy muted>
        {shared
          ? 'Revisit saved photos and videos your partner has opened.'
          : 'Come back to finish a stop or add photos whenever you like.'}
      </Copy>
      {stops.map(({ id, visit }) => (
        <Pressable
          key={id}
          accessibilityRole="button"
          accessibilityLabel={
            'Revisit ' +
            titles[id] +
            ', ' +
            progress(visit) +
            (visit.completion ? ', ' + memoryTime(visit.completion.at) : '')
          }
          onPress={() => open(id)}
          style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
        >
          <Card>
            <PageLabel id={id} chapter={visit} />
            <Copy>{progress(visit)}</Copy>
            <View style={styles.nav}>
              <Copy muted>
                {visit.completion
                  ? memoryTime(visit.completion.at)
                  : visit.bonus
                    ? 'Optional stop'
                    : 'Still open'}
              </Copy>
              <Text style={[layout.link, { color: colors.primaryAction }]}>View page ›</Text>
            </View>
          </Card>
        </Pressable>
      ))}
    </>
  );
}

export function MemoryHeader({
  id,
  chapter,
  shared,
}: {
  id: AdventureChapter;
  chapter: AdventureVisit;
  shared: boolean;
}) {
  const colors = useColors();
  return (
    <>
      <Heading>Our scrapbook</Heading>
      <Card>
        <PageLabel id={id} chapter={chapter} />
        <Copy muted>{progress(chapter)}</Copy>
        {chapter.completion ? <Copy>Completed · {memoryTime(chapter.completion.at)}</Copy> : null}
        {chapter.message ? (
          <View style={[layout.note, { borderLeftColor: colors.primary }]}>
            <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>A NOTE FROM JACK</Text>
            <Copy>{chapter.message}</Copy>
          </View>
        ) : (
          <Copy>
            {shared
              ? 'No memory saved here yet.'
              : chapter.bonus
                ? 'An optional stop. Come back anytime.'
                : 'Visit this stop to start a memory.'}
          </Copy>
        )}
        {shared && chapter.video && !chapter.openedAt ? (
          <Copy muted>This video hasn’t been opened yet.</Copy>
        ) : null}
      </Card>
    </>
  );
}

export function QuizMemory({ chapter, shared }: { chapter: AdventureVisit; shared: boolean }) {
  const saved = (chapter.questions ?? []).filter((q) =>
    Object.prototype.hasOwnProperty.call(chapter.responses ?? {}, q.id)
  );
  return (
    <Card>
      <Heading>Our little quiz</Heading>
      {!saved.length ? <Copy muted>No answers saved.</Copy> : null}
      {saved.map((q) => {
        const option = q.options.find((o) => o.id === chapter.responses?.[q.id]);
        return (
          <View key={q.id} style={styles.question}>
            <Copy>{q.text}</Copy>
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
