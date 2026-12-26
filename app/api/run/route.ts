import { NextRequest } from "next/server";

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  try {
    const { inputs } = await req.json();
    const apiUrl = process.env.DIFY_API_URL || "https://api.dify.ai/v1";

    const difyRes = await fetch(`${apiUrl}/workflows/run`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.DIFY_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        inputs,
        response_mode: "streaming",
        user: "qa-agent-web-user",
      }),
    });

    if (!difyRes.ok || !difyRes.body) {
      const errText = await difyRes.text();
      return new Response(
        JSON.stringify({ error: errText || "Dify API error" }),
        {
          status: difyRes.status,
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    return new Response(difyRes.body, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Workflow error";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
