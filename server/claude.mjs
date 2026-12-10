import Anthropic from "@anthropic-ai/sdk";

let client = null;
export const hasClaude = () => Boolean(process.env.ANTHROPIC_API_KEY);

/** Ask Claude for JSON. Throws if there is no key or the answer is not JSON. */
export async function askClaude(system, user, maxTokens = 4000) {
  if (!hasClaude()) throw new Error("ANTHROPIC_API_KEY is not set");
  client ??= new Anthropic();
  const res = await client.beta.messages.create({
    model: "claude-sonnet-5-5",
    max_tokens: maxTokens,
    // low effort keeps answers fast enough for a live demo
    output_config: { effort: "low" },
    // if a safety classifier declines, the API retries on a fallback model in the same call
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: system + "\nReturn only valid JSON, no text around it.",
    messages: [{ role: "user", content: user }],
  });
  if (res.stop_reason === "refusal") throw new Error("Claude declined");
  const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
}
