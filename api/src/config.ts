export type Config = { table: string; geminiModel: string; keyParam: string; dailyCalls: number; allowOrigin: string };

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const need = (k: string) => {
    const v = env[k];
    if (!v) throw new Error(`${k} is not set`);
    return v;
  };
  return {
    table: need("TABLE"),
    geminiModel: env.GEMINI_MODEL || "gemini-flash-lite-latest",
    keyParam: need("GEMINI_KEY_PARAM"),
    dailyCalls: Number(need("DAILY_MODEL_CALLS")),
    allowOrigin: need("ALLOW_ORIGIN"),
  };
}
