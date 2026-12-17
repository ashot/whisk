import React from "react";

export function Chevron({
  left,
  down,
}: {
  left?: boolean;
  down?: boolean;
}): React.ReactElement {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="calendar-chevron">
      <path
        d={
          left ? "M14.5 6l-6 6 6 6" : down ? "M7 10l5 5 5-5" : "M9.5 6l6 6-6 6"
        }
      />
    </svg>
  );
}
