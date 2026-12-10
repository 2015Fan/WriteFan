import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function base({ size = 18, ...rest }: IconProps) {
  return {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.35,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    ...rest,
  };
}

export function GlyphPlus(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M12 5.2v13.6M5.2 12h13.6" />
    </svg>
  );
}

/** 印章：一方框加一道内白，用在「请人评一评」上。 */
export function GlyphSeal(props: IconProps) {
  return (
    <svg {...base(props)}>
      <rect x="4.2" y="4.2" width="15.6" height="15.6" rx="3.2" />
      <path d="M8.6 12h6.8" />
    </svg>
  );
}

export function GlyphFolder(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M3.4 7.4a2 2 0 0 1 2-2h3.9l2 2.2h7.3a2 2 0 0 1 2 2v7.6a2 2 0 0 1-2 2H5.4a2 2 0 0 1-2-2z" />
    </svg>
  );
}

export function GlyphGear(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M12 3.2v2.3M12 18.5v2.3M3.2 12h2.3M18.5 12h2.3M5.9 5.9l1.6 1.6M16.5 16.5l1.6 1.6M18.1 5.9l-1.6 1.6M7.5 16.5l-1.6 1.6" />
    </svg>
  );
}

export function GlyphSun(props: IconProps) {
  return (
    <svg {...base(props)}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.4 5.4l1.7 1.7M16.9 16.9l1.7 1.7M18.6 5.4l-1.7 1.7M7.1 16.9l-1.7 1.7" />
    </svg>
  );
}

export function GlyphMoon(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M19.8 14.4a8.3 8.3 0 0 1-10.4-10 8.6 8.6 0 1 0 10.4 10z" />
    </svg>
  );
}

/** 主题：四块颜色里空出一块，像调色盘。 */
export function GlyphPalette(props: IconProps) {
  return (
    <svg {...base(props)}>
      <rect x="4" y="4" width="6.3" height="6.3" rx="1.3" />
      <rect x="13.7" y="4" width="6.3" height="6.3" rx="1.3" />
      <rect x="4" y="13.7" width="6.3" height="6.3" rx="1.3" />
      <circle cx="16.85" cy="16.85" r="3.15" />
    </svg>
  );
}

export function GlyphClose(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M6.4 6.4l11.2 11.2M17.6 6.4L6.4 17.6" />
    </svg>
  );
}

export function GlyphExport(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M12 14.6V4.2M8 8.1L12 4l4 4.1" />
      <path d="M5 15.6v3.6a1.6 1.6 0 0 0 1.6 1.6h10.8a1.6 1.6 0 0 0 1.6-1.6v-3.6" />
    </svg>
  );
}

export function GlyphPen(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M4 20l1-4.1L16.3 4.6a1.7 1.7 0 0 1 2.4 0l.7.7a1.7 1.7 0 0 1 0 2.4L8.1 19 4 20z" />
      <path d="M14.6 6.3l3.2 3.2" />
    </svg>
  );
}

export function GlyphSpark(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M12 3.4l1.7 5.1 5.1 1.7-5.1 1.7-1.7 5.1-1.7-5.1-5.1-1.7 5.1-1.7z" />
      <path d="M18.6 15.4l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" opacity=".6" />
    </svg>
  );
}

export function GlyphCopy(props: IconProps) {
  return (
    <svg {...base(props)}>
      <rect x="8.6" y="8.6" width="10.8" height="10.8" rx="1.8" />
      <path d="M15.4 5.6H6.4a1.8 1.8 0 0 0-1.8 1.8v9" />
    </svg>
  );
}

export function GlyphArrow(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M4.4 12h15.2M14 6.6L19.6 12 14 17.4" />
    </svg>
  );
}

export function GlyphSliders(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M4 8.4h8.2M16.4 8.4h3.6M4 15.6h3.2M11.6 15.6h8.4" />
      <circle cx="14.2" cy="8.4" r="2.4" />
      <circle cx="9.4" cy="15.6" r="2.4" />
    </svg>
  );
}

/** 空态插画：一页微斜的纸、三行字迹与一点暖光 */
export function InkPage({ width = 168 }: { width?: number }) {
  return (
    <svg
      width={width}
      height={width * 0.7}
      viewBox="0 0 200 140"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.05"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <rect x="54" y="20" width="92" height="110" rx="1.5" transform="rotate(-2 100 75)" opacity=".3" />
      <rect x="58" y="18" width="90" height="108" rx="1.5" transform="rotate(-2 103 72)" />
      <path d="M76 46l56-2M77 62l54-2M79 78l40-1.5" opacity=".5" />
      <circle cx="158" cy="30" r="3.4" fill="var(--rf-amber, #bf7440)" stroke="none" opacity=".8" />
      <path d="M62 132h84" opacity=".18" />
    </svg>
  );
}
