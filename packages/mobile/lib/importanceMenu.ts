// A long press on a conversation asks where it belongs: Important or not.
// The answer is a hand placement (markInLens), which also moves the rest of
// what that sender started and teaches Important's description, so mail
// like it lands right from then on.
import { ActionSheetIOS, Alert, Platform } from "react-native";
import * as Haptics from "expo-haptics";
import { IMPORTANT, inLens } from "@mail/shared/src/lib/lenses";
import { mailStore } from "@mail/shared/src/store/mailStore";
import { inboxLenses } from "@mail/shared/src/store/selectors";
import type { Thread } from "@mail/shared/src/store/types";

export function importanceMenu(threadId: string): void {
  const st = mailStore.getState();
  const thread = st.threads[threadId] as Thread | undefined;
  if (!thread) return;
  const important = inLens(thread, inboxLenses(st)[0]);
  const from = thread.participants[0];
  const title = from?.name || from?.email || thread.subject;
  const message = `Now in ${important ? "Important" : "Other"}. Other mail this sender started moves with it.`;
  const place = (belongs: boolean) => mailStore.getState().markInLens(belongs, [threadId], IMPORTANT);
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  if (Platform.OS === "ios") {
    ActionSheetIOS.showActionSheetWithOptions(
      { title, message, options: ["Important", "Not important", "Cancel"], cancelButtonIndex: 2 },
      (i) => {
        if (i === 0) place(true);
        if (i === 1) place(false);
      },
    );
    return;
  }
  Alert.alert(title, message, [
    { text: "Important", onPress: () => place(true) },
    { text: "Not important", onPress: () => place(false) },
    { text: "Cancel", style: "cancel" },
  ]);
}
