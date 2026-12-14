import React from "react";

/** The brand's image mark (brand.config.ts `markSrc`), drawn in the current
 *  text colour so it follows the theme like the glyph mark does. */
export function BrandImage({ className }: { className?: string }): React.ReactElement {
  const mask = `url(${import.meta.env.BASE_URL}${__BRAND__.markSrc}) center / contain no-repeat`;
  return (
    <span
      className={className}
      aria-hidden
      style={{
        display: "inline-block",
        width: "1.15em",
        height: "1.15em",
        verticalAlign: "-0.2em",
        backgroundColor: "currentColor",
        mask,
        WebkitMask: mask,
      }}
    />
  );
}
