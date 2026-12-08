/* 像素小画：全部由代码里的字符网格绘制，不依赖任何图片资源。 */

type Palette = Record<string, string>;

function PixelArt({
  rows,
  palette,
  width,
  className,
}: {
  rows: string[];
  palette: Palette;
  width: number;
  className?: string;
}) {
  const cols = Math.max(...rows.map((row) => row.length));
  const height = (width * rows.length) / cols;
  return (
    <svg
      className={className}
      width={width}
      height={height}
      viewBox={`0 0 ${cols} ${rows.length}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      {rows.flatMap((row, y) =>
        [...row].map((ch, x) => {
          const fill = palette[ch];
          if (!fill) return null;
          return <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={fill} />;
        }),
      )}
    </svg>
  );
}

const SAIL = [
  ".....c......",
  "....ccc.....",
  "...ccccc....",
  "..ccccccc...",
  ".ccccccccc..",
  "....bbb.....",
  "....bbb.....",
  "....bbb.....",
  "..ooooooo...",
  ".ooooooooo..",
  "..ooooooo...",
  "...ooooo....",
];

export function LogoMark({ size = 24 }: { size?: number }) {
  return (
    <PixelArt
      rows={SAIL}
      width={size}
      className="jf-logo-mark"
      palette={{ c: "#8fbdd1", b: "#4f87a2", o: "#e08a52" }}
    />
  );
}

const SPARK = [
  "....c....",
  "...ccc...",
  "..ccccc..",
  ".ccccccc.",
  "cccoocccc",
  ".ccccccc.",
  "..ccccc..",
  "...ccc...",
  "....c....",
];

export function SparkIcon({ size = 14 }: { size?: number }) {
  return <PixelArt rows={SPARK} width={size} palette={{ c: "currentColor", o: "#e08a52" }} />;
}

const PEN = [
  "......oo.",
  ".....ooo.",
  "....ooo..",
  "...ooo...",
  "..ooo....",
  ".ooo.....",
  "ooo......",
  "cc.......",
  "c........",
];

export function PenIcon({ size = 14 }: { size?: number }) {
  return <PixelArt rows={PEN} width={size} palette={{ o: "currentColor", c: "#5fa3b5" }} />;
}

const PLUS = [
  "..ccc..",
  "..ccc..",
  "ccccccc",
  "ccccccc",
  "ccccccc",
  "..ccc..",
  "..ccc..",
];

export function PlusIcon({ size = 14 }: { size?: number }) {
  return <PixelArt rows={PLUS} width={size} palette={{ c: "currentColor" }} />;
}

const FOLDER = [
  ".........",
  ".cccc....",
  "cccccc...",
  "cccccccc.",
  "cccccccc.",
  "cccccccc.",
  ".cccccc..",
];

export function FolderIcon({ size = 15 }: { size?: number }) {
  return <PixelArt rows={FOLDER} width={size} palette={{ c: "currentColor" }} />;
}

const GEAR = [
  "..c...c..",
  ".ccccccc.",
  ".cc...cc.",
  "ccc...ccc",
  ".c.....c.",
  "ccc...ccc",
  ".cc...cc.",
  ".ccccccc.",
  "..c...c..",
];

export function GearIcon({ size = 15 }: { size?: number }) {
  return <PixelArt rows={GEAR} width={size} palette={{ c: "currentColor" }} />;
}

const CLOSE = [
  ".c...c.",
  ".cc.cc.",
  "..ccc..",
  "..ccc..",
  ".cc.cc.",
  ".c...c.",
];

export function CloseIcon({ size = 13 }: { size?: number }) {
  return <PixelArt rows={CLOSE} width={size} palette={{ c: "currentColor" }} />;
}

const EXPORT = [
  "....c....",
  "...ccc...",
  "..ccccc..",
  ".ccccccc.",
  "....c....",
  "....c....",
  "....c....",
  "..ooooo..",
  "..ooooo..",
];

export function ExportIcon({ size = 14 }: { size?: number }) {
  return <PixelArt rows={EXPORT} width={size} palette={{ c: "currentColor", o: "currentColor" }} />;
}

const HERO = [
  "....................................",
  "....s..........s....................",
  "..........s.........................",
  "...............MMMM.................",
  "..............MMMMMM................",
  "...............MMMM.................",
  "....s...............................",
  "......................s.............",
  ".............SS.....................",
  "............SSSS....................",
  "...........SSSSSS...................",
  "..........SSSSSSSS..................",
  ".........SSSSSSSSSS.................",
  "............BB......................",
  "............BB......................",
  "....OOOOOOOOOOOOOOOOO...............",
  ".....OOOOOOOOOOOOOOO................",
  "......OOOOOOOOOOOOO.................",
  ".wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww...",
  "..w..w...w..w...w..w...w..w..w......",
  "....................................",
];

export function HeroScene({ width = 260 }: { width?: number }) {
  return (
    <PixelArt
      rows={HERO}
      width={width}
      className="jf-hero-scene"
      palette={{
        s: "#8fb9c8",
        M: "#eda463",
        S: "#7fb2c8",
        B: "#4f8199",
        O: "#e08a52",
        w: "#6fa8bf",
      }}
    />
  );
}

const DESK = [
  "..........................",
  "....WWWWWWWWWWWWWW........",
  "....W............W........",
  "....W..wwwwwwww..W........",
  "....W............W........",
  "....W..wwwwww....W........",
  "....W............W........",
  "....W..wwwwwwww..W........",
  "....WWWWWWWWWWWWWW........",
  "..................OO......",
  ".................OOOO.....",
  "................OOOO......",
  "...............OOOO.......",
  "..............OOOO........",
  ".............OOOO.........",
  "............cccc..........",
  "..........cc..............",
];

export function DeskScene({ width = 120 }: { width?: number }) {
  return (
    <PixelArt
      rows={DESK}
      width={width}
      className="jf-desk-scene"
      palette={{ W: "#e8f1f5", w: "#7e98a5", O: "#e08a52", c: "#5fa3b5" }}
    />
  );
}

const SUN = [
  "...c...c.",
  "....c.c..",
  "..ooooo..",
  ".oo...oo.",
  ".o..o..o.",
  ".oo...oo.",
  "..ooooo..",
  "....c.c..",
  "...c...c.",
];

export function SunIcon({ size = 15 }: { size?: number }) {
  return <PixelArt rows={SUN} width={size} palette={{ c: "currentColor", o: "#e0a05f" }} />;
}

const MOON = [
  "...ccc....",
  "..ccc.....",
  ".ccc......",
  ".ccc......",
  ".ccc......",
  ".ccc......",
  ".ccc......",
  "..ccc.....",
  "...ccc....",
  "......c...",
];

export function MoonIcon({ size = 15 }: { size?: number }) {
  return <PixelArt rows={MOON} width={size} palette={{ c: "currentColor" }} />;
}
