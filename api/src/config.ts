export type Config = { geminiModel: string; dailyCalls: number; allowOrigin: string };

/** Settings from the Worker's environment (wrangler.toml [vars]). */
export function loadConfig(env: Record<string, unknown>): Config {
  const need = (k: string) => {
    const v = env[k];
    if (typeof v !== "string" || !v) throw new Error(`${k} is not set`);
    return v;
  };
  return {
    geminiModel: (env.GEMINI_MODEL as string | undefined) || "gemini-flash-lite-latest",
    dailyCalls: Number(need("DAILY_MODEL_CALLS")),
    allowOrigin: need("ALLOW_ORIGIN"),
  };
}
