export type Lang = "en" | "zh";

const en = {
  title: "Traffic Ask",
  tagline: "Ask about freeway traffic measured by Traffic Watch. An AI model answers, but only from typed data queries, and every query it made is listed under the answer.",
  placeholder: "Ask about speeds on I-105: by hour, weekday or date…",
  ask: "Ask",
  asking: "Asking…",
  examplesTitle: "Try",
  examples: ["Which weekday hour is slowest on I-105?", "Compare last week with the week before.", "What is the typical speed on weekends?"],
  quota: "Today's free quota for the AI model is used up. Try again tomorrow.",
  busy: "Busy answering other questions. Try again in a moment.",
  rate: "The AI model's free tier allows only a few questions a minute. Try again in a minute.",
  timeout: "That question took too long to answer. Try a simpler or narrower one.",
  error: "Something went wrong. Try again.",
  inputErrors: { empty: "Type a question first.", too_long: "Questions can be at most 300 characters.", json: "Something went wrong. Try again.", too_large: "Questions can be at most 300 characters." } as Record<string, string>,
  weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  callsTitle: "How this was answered",
  callsNone: "No data query was needed.",
  chartTitle: "Median speed, mph",
  thin: "pale: fewer than 3 windows",
  summary: {
    hours: (w: number) => `24 hours, ${w} windows`,
    weekdays: (w: number) => `7 weekdays, ${w} windows`,
    days: (d: number) => `${d} days`,
    compare: () => "2 periods",
    cameras: (n: number) => `${n} camera${n === 1 ? "" : "s"}`,
    latest: () => "latest window",
    error: (m: string) => `error: ${m}`,
  },
  footData: "Data: Traffic Watch (Caltrans cameras), collected about hourly.",
  footModel: "Answers by Google's Gemini on its free tier, with a daily limit. Questions are not stored here, but they are sent to Gemini, whose free tier may use them to improve Google's models.",
  footSource: "Source code",
};

const zh: typeof en = {
  title: "Traffic Ask",
  tagline: "用一句话问 Traffic Watch 测到的高速公路车流。AI 模型来回答，但它只能通过固定的数据查询拿数字，每次查询都列在回答下面。",
  placeholder: "问问 I-105 的车速：按小时、按星期或按日期…",
  ask: "提问",
  asking: "正在查询…",
  examplesTitle: "试试",
  examples: ["I-105 工作日哪个小时最慢？", "上周和再上一周相比，车速有什么变化？", "周末的车速一般是多少？"],
  quota: "今天 AI 模型的免费额度用完了，明天再来试试。",
  busy: "正在回答其他问题，请稍后再试。",
  rate: "AI 模型的免费版每分钟只能回答几个问题，请过一分钟再试。",
  timeout: "这个问题回答得太久了，换个简单一点或范围小一点的问法试试。",
  error: "出错了，请再试一次。",
  inputErrors: { empty: "请先输入问题。", too_long: "问题最多 300 个字。", json: "出错了，请再试一次。", too_large: "问题最多 300 个字。" },
  weekdays: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
  callsTitle: "回答是怎么得出的",
  callsNone: "这个问题不需要查数据。",
  chartTitle: "车速中位数，mph",
  thin: "浅色：少于 3 个时段",
  summary: {
    hours: (w: number) => `24 个小时，共 ${w} 个时段`,
    weekdays: (w: number) => `7 天，共 ${w} 个时段`,
    days: (d: number) => `${d} 天`,
    compare: () => "两段时间",
    cameras: (n: number) => `${n} 个摄像头`,
    latest: () => "最近一个时段",
    error: (m: string) => `出错：${m}`,
  },
  footData: "数据：Traffic Watch（Caltrans 摄像头），大约每小时采集一次。",
  footModel: "回答由 Google Gemini 的免费版生成，每天有次数上限。这里不保存提问，但提问会发给 Gemini，免费版可能会用它来改进 Google 的模型。",
  footSource: "源代码",
};

export const STRINGS = { en, zh };
export type Strings = typeof en;

export function detectLang(): Lang {
  const q = new URLSearchParams(location.search).get("lang");
  if (q === "en" || q === "zh") return q;
  try {
    const s = localStorage.getItem("lang");
    if (s === "en" || s === "zh") return s;
  } catch { /* storage blocked */ }
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}
