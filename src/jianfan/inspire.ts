import { chat, complete, type ChatMessage } from "./api";

export interface Analysis {
  title?: string;
  genre: string;
  targetWords: number;
  assumptions: string[];
  summary: string;
}

export interface Question {
  q: string;
  hint?: string;
  options?: string[];
}

export interface Section {
  title: string;
  words: number;
}

export interface Flag {
  quote: string;
  reason: string;
}

export const DEFAULT_WORDS = 5000;

const STYLE_RULE =
  "读者是想写点东西的普通人。语言自然、具体，少形容词，不喊口号，不写“在这个快节奏的时代”这类空话。";

const CN_DIGITS: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

/** 把“两百/三百/一千二”这类中文数字换成阿拉伯数字。 */
function chineseNumber(text: string): number {
  let total = 0;
  let section = 0;
  let digit = 0;
  for (const char of text) {
    if (CN_DIGITS[char] !== undefined) {
      digit = CN_DIGITS[char];
      continue;
    }
    if (char === "十" || char === "百" || char === "千") {
      const unit = char === "十" ? 10 : char === "百" ? 100 : 1000;
      section += (digit || 1) * unit;
      digit = 0;
      continue;
    }
    if (char === "万") {
      total += (section + digit) * 10000;
      section = 0;
      digit = 0;
    }
  }
  return total + section + digit;
}

/**
 * 从用户那句话里读字数。只在“数字 + 字/词”这种明确说法上生效，
 * 避免把“第 2 节”“2026 年”当成目标字数。
 */
export function inferTargetWords(topic: string): number | null {
  const ascii = topic.match(/(\d{2,5})\s*(?:个)?\s*(?:字|字符|词)/);
  if (ascii) {
    const value = Number(ascii[1]);
    if (value >= 50 && value <= 20000) return value;
  }
  const cn = topic.match(/([零一二两三四五六七八九十百千万]{1,8})\s*(?:个)?\s*(?:字|词)/);
  if (cn) {
    const value = chineseNumber(cn[1]);
    if (value >= 50 && value <= 20000) return value;
  }
  return null;
}

/** 从模型输出里抠出第一段 JSON，容忍 ```json 围栏和前后废话。 */
export function parseJsonLoose<T>(text: string): T {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const starts = [cleaned.indexOf("{"), cleaned.indexOf("[")].filter((i) => i >= 0);
  if (starts.length === 0) throw new Error("模型没有返回 JSON");
  const start = Math.min(...starts);
  const open = cleaned[start];
  const close = open === "{" ? "}" : "]";
  const end = cleaned.lastIndexOf(close);
  if (end <= start) throw new Error("JSON 不完整");
  return JSON.parse(cleaned.slice(start, end + 1)) as T;
}

async function ask(connId: string | null, messages: ChatMessage[], maxTokens = 1200): Promise<string> {
  const out = await complete(connId, messages, maxTokens);
  return out.text;
}

export async function analyzeTopic(
  connId: string | null,
  topic: string,
  targetWords: number,
): Promise<Analysis> {
  const text = await ask(connId, [
    {
      role: "system",
      content:
        "你是中文写作策划。只输出一个 JSON 对象，不要解释、不要 Markdown。" +
        '字段：{"title":"文章标题（不超过16字，像正式发表的文章那样）","genre":"文体","targetWords":数字,"assumptions":["假设1","假设2","假设3"],"summary":"一句话说清这篇要写什么"}。',
    },
    {
      role: "user",
      content:
        `主题或想法：${topic}\n目标字数：${targetWords}\n` +
        `请判断文体，给出 3 条你会先假定成立的写作前提。` +
        `用户说的篇幅就是上限，不要擅自放大；200 字就按 200 字写，不要按长文规划。`,
    },
  ]);
  const raw = parseJsonLoose<Partial<Analysis>>(text);
  return {
    title: raw.title?.trim().slice(0, 24),
    genre: raw.genre?.trim() || "随笔",
    targetWords: Number(raw.targetWords) > 0 ? Number(raw.targetWords) : targetWords,
    assumptions: (raw.assumptions ?? []).filter(Boolean).slice(0, 3),
    summary: raw.summary?.trim() || topic,
  };
}

export async function askQuestions(
  connId: string | null,
  topic: string,
  analysis: Analysis,
  known: { q: string; a: string }[],
  count = 3,
): Promise<Question[]> {
  const knownText =
    known.length === 0
      ? "（还没有回答）"
      : known.map((k) => `问：${k.q}\n答：${k.a || "跳过"}`).join("\n");
  const text = await ask(connId, [
    {
      role: "system",
      content:
        "你在帮一个普通人把模糊的想法问清楚。只输出 JSON 数组，不要解释。" +
        '每项：{"q":"问题","hint":"为什么问（≤20字）","options":["可能的回答1","回答2"]}。' +
        "问题要具体、能直接影响正文，不要问“你想表达什么”这种空话。",
    },
    {
      role: "user",
      content: `主题：${topic}\n理解：${analysis.summary}\n已知：\n${knownText}\n请再问 ${count} 个最关键的问题。`,
    },
  ]);
  const list = parseJsonLoose<Question[]>(text);
  return (Array.isArray(list) ? list : [])
    .filter((q) => q && typeof q.q === "string")
    .slice(0, count)
    .map((q) => ({
      q: q.q.trim(),
      hint: q.hint?.trim(),
      options: (q.options ?? []).filter(Boolean).slice(0, 3),
    }));
}

export async function makeOutline(
  connId: string | null,
  topic: string,
  analysis: Analysis,
  known: { q: string; a: string }[],
  targetWords: number,
): Promise<Section[]> {
  const total = Math.max(50, Math.round(targetWords));
  const plan =
    total <= 300
      ? `只分 1 节，这一节就是 ${total} 字，不要再拆`
      : total <= 900
        ? `分 2–3 节，合计约 ${total} 字，每节 150–450 字`
        : total <= 2000
          ? `分 3–4 节，合计约 ${total} 字，每节 300–700 字`
          : `分 5–7 节，合计约 ${total} 字，每节 500–1200 字`;
  const knownText =
    known.length === 0
      ? "（无）"
      : known.map((k) => `问：${k.q}\n答：${k.a || "跳过"}`).join("\n");
  const text = await ask(connId, [
    {
      role: "system",
      content:
        "你是中文写作策划。只输出 JSON：{\"sections\":[{\"title\":\"小节标题\",\"words\":数字}]}。" +
        `${plan}。` +
        "小节标题必须指向正文内容本身，写这一节要讲什么；" +
        "不要出现“如何写/怎么写/句式如何建立/语气取舍/方法/技巧/过渡设计”这类写作过程标题。" +
        "标题要具体，不要“引言/结语”这类空标题。",
    },
    {
      role: "user",
      content:
        `主题：${topic}\n文体：${analysis.genre}\n理解：${analysis.summary}\n问答：\n${knownText}\n` +
        `请给出分节大纲。这是一篇给读者看的成品，不是写作教程；` +
        `如果文体是发言稿、开场白或书信，每一节都应当是可直接使用的内容。`,
    },
  ], 1500);
  const raw = parseJsonLoose<{ sections?: Section[] }>(text);
  let sections = (raw.sections ?? [])
    .filter((s) => s && s.title)
    .map((s) => ({ title: String(s.title).trim(), words: Number(s.words) || 700 }));
  if (sections.length === 0) throw new Error("大纲为空，换个模型或重试");

  const maxSections = total <= 300 ? 1 : total <= 900 ? 3 : total <= 2000 ? 4 : 7;
  sections = sections.slice(0, maxSections);

  // 小篇幅尤其容易被模型放大；按总量收一次，别让 200 字变成 5000 字。
  const sum = sections.reduce((value, section) => value + section.words, 0);
  if (sum > 0 && (total <= 1600 || Math.abs(sum - total) > total * 0.3)) {
    const factor = total / sum;
    sections = sections.map((section) => ({
      ...section,
      words: Math.max(50, Math.round(section.words * factor)),
    }));
  }
  return sections.slice(0, 8);
}

export function sectionsToText(sections: Section[]): string {
  return sections.map((s, i) => `${i + 1}. ${s.title}（${s.words} 字）`).join("\n");
}

/** 用户改过的大纲：认「1. 标题（800 字）」，也认「## 标题 800」。 */
export function textToSections(text: string): Section[] {
  const out: Section[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim().replace(/^[-*#\s]+/, "");
    if (!trimmed) continue;
    const match = trimmed.match(/^(\d+[.、)）]\s*)?(.+?)\s*[（(]\s*(\d+)\s*字?\s*[)）]\s*$/);
    if (match) {
      out.push({ title: match[2].trim(), words: Number(match[3]) });
    } else {
      out.push({ title: trimmed, words: 700 });
    }
  }
  return out;
}

export async function writeSection(
  connId: string | null,
  input: {
    topic: string;
    analysis: Analysis;
    outline: string;
    section: Section;
    index: number;
    total: number;
    previousTail: string;
    written: string;
    style: string;
    onDelta: (text: string) => void;
    onCancelReady?: (cancel: () => void) => void;
  },
): Promise<string> {
  const style = input.style.trim()
    ? `\n语气参考（只影响语气，不要照抄内容）：${input.style.trim()}`
    : "";
  const resume = input.written.trim()
    ? `\n这一节已经写到：\n"""${input.written.slice(-500)}"""\n请接着往下写，不要重复已有内容。`
    : "";
  const opening = input.written.trim()
    ? "你已经写了这一节的一部分，不要重复小标题，直接从已有正文后面接着写。"
    : input.total > 1
      ? `以小标题「## ${input.section.title}」开头，只写这一节。`
      : "直接写这一节的正文，不要写小标题，也不要重复全文标题。";
  const messages: ChatMessage[] = [
    {
      role: "system",
      content:
        "你是中文写作者，直接写作品正文。不要解释、不要总结、不要列提纲。" +
        "不要写创作过程、写作方法、遣词造句的自我评论；" +
        "即使小节标题看起来像在讲方法，也要把这一节写成成品内容，而不是写“我如何写”。" +
        "严格按给定的字数和上限收尾，不要写超。" +
        STYLE_RULE +
        style,
    },
    {
      role: "user",
      content:
        `全文主题：${input.topic}\n文体：${input.analysis.genre}\n大纲：\n${input.outline}\n\n` +
        `上一节结尾：${input.previousTail || "（这是第一节）"}\n` +
        `现在只写第 ${input.index + 1}/${input.total} 节：${input.section.title}，目标 ${input.section.words} 字。` +
        `这一节必须是可直接放进成品的正文：不要写“我为什么这样写”“句式怎么选”这类元叙述。` +
        `写到目标字数就收尾，硬上限 ${Math.max(80, Math.round(input.section.words * 1.12))} 字，宁短勿长。` +
        opening +
        resume,
    },
  ];

  let text = input.written;
  return new Promise<string>((resolve, reject) => {
    void chat({
      connId,
      messages,
      onDelta: (piece) => {
        text += piece;
        input.onDelta(piece);
      },
      onDone: () => resolve(text),
      onError: (message) => reject(new Error(message)),
    }).then((cancel) => {
      input.onCancelReady?.(cancel);
    });
  });
}

export async function findFlags(connId: string | null, draft: string): Promise<Flag[]> {
  const text = await ask(connId, [
    {
      role: "system",
      content:
        "你是事实核查编辑。只输出 JSON 数组，不要解释。每项：" +
        '{"quote":"原文中连续的一句（必须逐字摘录，≤40字）","reason":"为什么需要核实（≤30字）"}。' +
        "只挑真正需要核实的事实、数字、时间、引语；没有就输出 []。最多 6 条。",
    },
    { role: "user", content: `请标出这篇稿子里需要作者核实的句子：\n\n${draft.slice(0, 12000)}` },
  ], 800);
  const list = parseJsonLoose<Flag[]>(text);
  return (Array.isArray(list) ? list : [])
    .filter((f) => f && typeof f.quote === "string" && f.quote.trim())
    .slice(0, 6)
    .map((f) => ({ quote: f.quote.trim(), reason: (f.reason ?? "").trim() }));
}

export type EditAction = "expand" | "shorten" | "polish" | "rewrite" | "custom";

/** 创作模式选中文字的改写请求：只让它交回改写后的正文。 */
export function selectionMessages(input: {
  action: EditAction;
  custom?: string;
  title: string;
  before: string;
  selected: string;
  after: string;
}): ChatMessage[] {
  const how: Record<EditAction, string> = {
    expand: "扩写：保持原意和语气，写得更具体、更有画面。长度约为原文的 1.4 到 1.7 倍，绝不超过 1.8 倍。",
    shorten: "缩写：保留关键信息，删掉重复和空话。压到原文的 50% 到 60%，不要改写成另一篇。",
    polish: "润色：不改变意思、结构和段落数，只让句子更顺、更准确。长度控制在原文的 90% 到 110%，不得新增段落或新细节。",
    rewrite: "重写：意思可以保留，但句式和用词要明显不同。长度与原文相当（80% 到 120%）。",
    custom: `按这个要求改：${input.custom?.trim() || "写得更好"}。不要超过原文的 1.5 倍。`,
  };
  const n = input.selected.replace(/\s/g, "").length;
  return [
    {
      role: "system",
      content:
        "你在帮一个普通人改稿。只输出改写后的这一段文字本身：不要解释、不要加引号、不要重复上下文、不要 Markdown 标题。" +
        "必须严格遵守长度要求，宁可短一点，也不要写超。",
    },
    {
      role: "user",
      content:
        `文章标题：${input.title}\n` +
        `前文（只作参考，不要改写）：${input.before.slice(-400) || "（无）"}\n\n` +
        `需要改写的选中文字（共 ${n} 字）：\n"""${input.selected}"""\n\n` +
        `后文（只作参考，不要改写）：${input.after.slice(0, 400) || "（无）"}\n\n` +
        `要求：${how[input.action]}`,
    },
  ];
}

/**
 * 创作区对话改写：选区就只改选中的段落，没有选区就改全文。
 * 不预设动作，要求完全由写作者输入。
 */
export function rewriteChatMessages(input: {
  title: string;
  instruction: string;
  selected?: string;
  fullText?: string;
}): ChatMessage[] {
  const selected = input.selected?.trim();
  const scope = selected ? "选中段落" : "全文";
  const original = selected || input.fullText?.trim() || "";
  const n = original.replace(/\s/g, "").length;
  return [
    {
      role: "system",
      content:
        "你在帮一位作者改稿。只输出改写后的正文本身：不要解释、不要加引号、不要重复原文、不要写 Markdown 标题或代码块。" +
        "保留原文合理的分段和语气；作者的要求优先。如果原文是全文，必须交出完整的改写稿，不能只给提纲或片段。" +
        "如果改写范围是选中段落，绝对不能把前后文写进结果，也不能替作者续写；只输出选中段落本身。",
    },
    {
      role: "user",
      content:
        `文章标题：${input.title}\n` +
        `改写范围：${scope}（共 ${n} 字）\n\n` +
        `原文：\n"""${original}"""\n\n` +
        `作者的要求：${input.instruction.trim()}`,
    },
  ];
}

export function composeMarkdown(title: string, sections: { title: string; text: string }[]): string {  const body = sections
    .map((s) => (s.text.trim().startsWith("##") ? s.text.trim() : `## ${s.title}\n\n${s.text.trim()}`))
    .join("\n\n");
  return `# ${title}\n\n${body}\n`;
}

export function countWords(text: string): number {
  return text.replace(/\s/g, "").length;
}

export function titleFromMarkdown(markdown: string, fallback: string): string {
  const line = markdown.split(/\r?\n/).find((l) => l.trim());
  return line ? line.replace(/^#+\s*/, "").trim().slice(0, 40) || fallback : fallback;
}

/** 灵感成稿转纯文本，给创作模式编辑用。 */
export function toPlainText(markdown: string): string {
  const lines = markdown.split(/\r?\n/).map((line) => {
    const trimmed = line.trimEnd().trim();
    if (!trimmed) return "";
    if (trimmed.startsWith("|")) {
      const cells = trimmed
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((cell) => cell.trim());
      if (cells.every((cell) => /^[-: ]*$/.test(cell))) return "";
      return cells.join("\t");
    }
    if (/^[-*_]{3,}$/.test(trimmed)) return "";
    let text = trimmed.replace(/^#+\s*/, "").replace(/^>\s?/, "");
    text = text.replace(/^[-*]\s+/, "· ");
    text = text
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "[图片：$1]")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/\*\*/g, "")
      .replace(/`/g, "")
      .replace(/~~/g, "");
    return text;
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
