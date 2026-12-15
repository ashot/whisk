import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { notesBlocks, type NotesBlock } from "@mail/shared/src/lib/eventDetail";
import { fonts, type Theme } from "../../lib/theme";

// An event's notes as native text. notesBlocks turns Google's plain text or
// HTML subset into styled runs; nothing from the notes is ever run, and only
// web and mail links open (in the system browser, or Whisk's composer).

const COLLAPSED_BLOCKS = 8;
const COLLAPSED_CHARS = 520;

export function EventDetailNotes({
  text,
  t,
  onLink,
}: {
  text: string;
  t: Theme;
  /** Opens a link from the notes; mail links go to Whisk's own composer. */
  onLink: (href: string) => void;
}): React.ReactElement | null {
  const blocks = useMemo(() => notesBlocks(text), [text]);
  const [open, setOpen] = useState(false);
  const { shown, clipped } = useMemo(() => clip(blocks, open), [blocks, open]);
  if (!blocks.length) return null;
  return (
    <View style={styles.notes}>
      {shown.map((block, index) =>
        block.runs.length === 0 ? (
          <View key={index} style={styles.gap} />
        ) : (
          <View key={index} style={[styles.block, { paddingLeft: block.depth * 14 }]}>
            {block.marker ? (
              <Text style={[styles.marker, { color: t.inkFaint }]}>{block.marker}</Text>
            ) : null}
            <Text style={[styles.text, { color: t.ink }]} selectable>
              {block.runs.map((run, i) => (
                <Text
                  key={i}
                  onPress={run.href ? () => onLink(run.href!) : undefined}
                  accessibilityRole={run.href ? "link" : undefined}
                  style={[
                    run.bold && { fontFamily: fonts.uiSemiBold },
                    run.italic && { fontStyle: "italic" },
                    (run.underline || run.href) && { textDecorationLine: "underline" },
                    run.href && { color: t.accent },
                  ]}
                >
                  {run.text}
                </Text>
              ))}
            </Text>
          </View>
        ),
      )}
      {clipped || open ? (
        <Pressable
          onPress={() => setOpen(!open)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={open ? "Show less of the notes" : "Show all notes"}
          style={styles.more}
        >
          <Text style={[styles.moreText, { color: t.accent }]}>{open ? "Show less" : "Show all notes"}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** The first few blocks of long notes, cut at a block boundary. */
function clip(blocks: NotesBlock[], open: boolean): { shown: NotesBlock[]; clipped: boolean } {
  if (open) return { shown: blocks, clipped: false };
  let chars = 0;
  const shown: NotesBlock[] = [];
  for (const block of blocks) {
    if (shown.length >= COLLAPSED_BLOCKS || (chars >= COLLAPSED_CHARS && shown.length > 0)) break;
    shown.push(block);
    chars += block.runs.reduce((sum, run) => sum + run.text.length, 0);
  }
  while (shown.length && shown[shown.length - 1].runs.length === 0) shown.pop();
  return { shown, clipped: shown.length < blocks.length };
}

const styles = StyleSheet.create({
  notes: { gap: 6 },
  block: { flexDirection: "row", gap: 7 },
  marker: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 22, minWidth: 12 },
  text: { flex: 1, fontFamily: fonts.ui, fontSize: 15, lineHeight: 22 },
  gap: { height: 4 },
  more: { alignSelf: "flex-start", paddingTop: 4 },
  moreText: { fontFamily: fonts.uiMedium, fontSize: 13.5 },
});
