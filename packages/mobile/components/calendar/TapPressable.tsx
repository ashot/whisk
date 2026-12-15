import React, { createContext, useContext, useRef, useState } from "react";
import { Pressable, type GestureResponderEvent, type PressableProps } from "react-native";
import { leftTap, type TouchPoint } from "./tap";

/** Whether the list around a TapPressable is moving (dragged, coasting, or
 *  scrolling itself to a day). A press that lands then is a touch to stop
 *  the list, never a tap on the row under the finger. */
export const ScrollGuard = createContext<(() => boolean) | null>(null);

/** A Pressable that is a tap only: once the finger travels more than about
 *  10pt (a sideways drag across a full-width row, which no scroll view
 *  claims), the press is off and lifting the finger does nothing. RN's own
 *  Pressable would still fire, since the finger never left the row. */
export function TapPressable({ onPress, onTouchStart, onTouchMove, style, ...props }: PressableProps): React.ReactElement {
  const scrolling = useContext(ScrollGuard);
  const start = useRef<TouchPoint | null>(null);
  const moved = useRef(false);
  // Drawn as not pressed once it stops being a tap.
  const [off, setOff] = useState(false);
  return (
    <Pressable
      {...props}
      onTouchStart={(e: GestureResponderEvent) => {
        start.current = { pageX: e.nativeEvent.pageX, pageY: e.nativeEvent.pageY };
        // A touch that lands while the list moves is not a tap either.
        const busy = !!scrolling?.();
        moved.current = busy;
        if (off !== busy) setOff(busy);
        onTouchStart?.(e);
      }}
      onTouchMove={(e: GestureResponderEvent) => {
        if (!moved.current && leftTap(start.current, e.nativeEvent)) {
          moved.current = true;
          setOff(true);
        }
        onTouchMove?.(e);
      }}
      onPress={(e) => {
        if (moved.current || scrolling?.()) return;
        onPress?.(e);
      }}
      style={typeof style === "function" ? (state) => style({ ...state, pressed: state.pressed && !off }) : style}
    />
  );
}
