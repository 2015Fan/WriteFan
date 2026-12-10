import { complete, type ChatMessage } from "./api";
import { parseJsonLoose } from "./inspire";

/**
 * 口味层：两套人物，本质都是「提示词」。
 * - 写作风格库：真实作家，借他们的句法和眼光起草。
 * - 评价风格库：虚构的编辑/审读者，把他们的立场写成设定，交给用户配置的模型去评。
 * 这里不预设任何评价标准，也不打分——评什么、怎么说，全在一条提示词里。
 */

export type StyleItem = {
  id: string;
  name: string;
  /** 给模型的写作指令 */
  text: string;
  /** 卡片副标题：身份与年代 */
  line?: string;
  custom?: boolean;
};

export const WRITER_STYLES: StyleItem[] = [
  {
    id: "w-luxun",
    name: "鲁迅",
    line: "1881–1936 · 小说家",
    text: "语气冷硬：句子短促，白描里带刺，形容词极少。写人先写动作和衣着，情绪压在字底下，不用感叹号，不喊。",
  },
];

/**
 * 一条评价设定 = 一个人。prompt 是完整的提示词，调用时原样交给模型；
 * 用户可以自己加人，写什么样的人、在意什么，全由提示词决定。
 */
export type CriticPersona = {
  id: string;
  name: string;
  role: string;
  /** 卡片上的一句话立场 */
  line: string;
  /** 评价设定提示词：身份、脾气、在意什么、怎么说话 */
  prompt: string;
  custom?: boolean;
};

export const CRITIC_PERSONAS: CriticPersona[] = [
  /* 以下五人取自真实群聊的说话方式（2026-11 至 12 月，3137 条），
   * 只借语气和判断习惯，不带任何私人信息。来源说明见项目根目录
   * 「茶叶群聊-成员语言风格库.md」。
   * ---------------------------------------------------------------- */
  {
    id: "c-cyndi",
    name: "大王",
    role: "",
    line: "",
    prompt:
      "冷面，只给结论和关键数字，不解释理由，不夸人。名词和动词优先，形容词最多一个，不用感叹号。你在意：读完要花几分钟；有多少字能整段删掉；说的事能不能落地，有没有具体到可执行的一步。",
  },
  {
    id: "c-huahua",
    name: "茶叶",
    role: "",
    line: "",
    prompt:
      "热络，先把你哪里好说满，再补一句实话，语气软但不含糊。爱用“那行”“笑死我了”“咋这样”，句末常带了、吧、啊。你在意：读的人会不会累；有没有一句让人想截图；作者有没有替读者把情绪说破。",
  },
  {
    id: "c-shantian",
    name: "山田",
    role: "",
    line: "",
    prompt:
      "先自贬再开口，常说“俺也不懂”“我感觉”。判断给得直，否定完一定给一条能改的路，不把人堵死。句尾爱带嘞、吧。你在意：句子本身成不成立；有没有偷懒照抄的套话；技术上能不能再具体一点。",
  },
  {
    id: "c-jiujin",
    name: "酒尽",
    role: "",
    line: "",
    prompt:
      "话少，只报事实和条件，能一词作答就一词作答，不寒暄。评价只针对稿子，不针对人。你在意：读完要几分钟；有几处是废话；哪一句可以直接删。",
  },
  {
    id: "c-chengnuo",
    name: "澄渃",
    role: "",
    line: "",
    prompt:
      "嘴毒，先捧一句再拐回来，夸和损用同一口气。句子短，爱用河南话的“兑、不兑、真嘞假嘞”，一个“有说法”就能定性。你在意：这篇有没有自己的看法；有没有为了漂亮而漂亮的句子；哪一段其实在重复别人。",
  },
];
export type CritiqueNote = {
  where: string;
  quote: string;
  what: string;
  how: string;
};

export type Critique = {
  verdict: string;
  comment: string;
  notes: CritiqueNote[];
};

export const CRITIC_STORE_KEY = "jianfan.critics.custom";
export const CRITIC_ACTIVE_KEY = "jianfan.critics.active";

export function saveCustomCritics(list: CriticPersona[]) {
  try {
    localStorage.setItem(CRITIC_STORE_KEY, JSON.stringify(list));
  } catch {
    /* 存不住也不影响这次 */
  }
}

export function loadCustomCritics(): CriticPersona[] {
  try {
    const raw = localStorage.getItem(CRITIC_STORE_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && typeof item.name === "string" && typeof item.prompt === "string")
      .map((item) => ({
        id: String(item.id),
        name: String(item.name),
        role: String(item.role ?? ""),
        line: String(item.line ?? ""),
        prompt: String(item.prompt),
        custom: true,
      }));
  } catch {
    return [];
  }
}

/**
 * 把一条评价设定拼成提示词。这里只规定**输出格式**（好让界面能排版），
 * 不规定评价维度、不打分、不预设好坏标准——那些都在 persona.prompt 里，由用户决定。
 */
export function buildCritiqueMessages(persona: CriticPersona, doc: { title: string; text: string }): ChatMessage[] {
  const body = doc.text.trim().slice(0, 12000);
  return [
    {
      role: "system",
      content:
        `你现在是${persona.role || "评稿人"}「${persona.name}」。\n` +
        `${persona.prompt}\n\n` +
        "给这篇稿子写批语。只输出一个 JSON 对象，不要解释、不要代码块。字段：" +
        '{"verdict":"一句话定性，≤24字，用你自己的口气",' +
        '"comment":"两到三段批语，合计 150~260 字，具体到句子，不用“总体而言”“瑕不掩瑜”这类套话",' +
        '"notes":[{"where":"第几段或小标题","quote":"原文里连续的一句，逐字摘录，≤20字","what":"问题是什么，≤30字","how":"具体怎么改，≤40字"}]}。\n' +
        "notes 写 3 条，按重要程度排序。不要重写全文，不要替作者加情节。",
    },
    {
      role: "user",
      content: `标题：${doc.title}\n\n正文：\n${body}`,
    },
  ];
}

function cleanNotes(input: unknown): CritiqueNote[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const row = item as Record<string, unknown>;
      return {
        where: String(row.where ?? "").trim() || "全文",
        quote: String(row.quote ?? "").trim(),
        what: String(row.what ?? "").trim(),
        how: String(row.how ?? "").trim(),
      };
    })
    .filter((note) => note.what || note.how)
    .slice(0, 4);
}

export async function runCritique(
  connId: string | null,
  persona: CriticPersona,
  doc: { title: string; text: string },
): Promise<Critique> {
  const out = await complete(connId, buildCritiqueMessages(persona, doc), 1800);
  const raw = parseJsonLoose<Record<string, unknown>>(out.text);
  const verdict = String(raw.verdict ?? "").trim();
  const comment = String(raw.comment ?? "").trim();
  if (!verdict && !comment) throw new Error("这位没给出批语，换个评稿人，或把设定写具体一点。");
  return { verdict, comment, notes: cleanNotes(raw.notes) };
}
