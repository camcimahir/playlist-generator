import fs from "fs";
import path from "path";
import OpenAI from "openai";

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null;
}

let apiKey = "AIzaSyAxuNeB79C4gb_d5Z7tNUNMGzgv-A0VHu8";
try {
  const envContent = fs.readFileSync(path.resolve(process.cwd(), ".env.local"), "utf8");
  for (const line of envContent.split("\n")) {
    if (line.startsWith("LLM_API_KEY=")) {
      apiKey = line.split("=")[1]?.trim().replace(/^["']|["']$/g, "") ?? apiKey;
    }
  }
} catch {}

const baseURL = "https://generativelanguage.googleapis.com/v1beta/openai/";
const openai = new OpenAI({ apiKey, baseURL, maxRetries: 0 });

async function testModel(model: string): Promise<void> {
  console.log(`\n--- Testing model: ${model} ---`);
  try {
    const res = await openai.chat.completions.create({
      model,
      messages: [{ role: "user", content: "Hello, respond with JSON: {\"status\": \"ok\"}" }],
      response_format: { type: "json_object" },
    });
    console.log(`✅ SUCCESS [${model}]:`, res.choices[0]?.message?.content);
  } catch (err: unknown) {
    const status = isRecord(err) && typeof err["status"] === "number" ? err["status"] : null;
    const message = err instanceof Error ? err.message : String(err);
    console.error(`❌ ERROR [${model}] - HTTP Status:`, status);
    console.error(`   Message:`, message);
  }
}

async function run(): Promise<void> {
  await testModel("gemini-3.1-flash-lite");
  await testModel("gemini-2.0-flash");
  await testModel("gemini-2.5-flash-lite");
  await testModel("gemini-3.5-flash");
  await testModel("gemini-2.5-flash");
}

void run();
