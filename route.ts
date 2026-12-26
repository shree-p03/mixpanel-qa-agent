import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file");

    if (!file || !(file instanceof Blob)) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    const difyForm = new FormData();
    difyForm.append("file", file, (file as File).name || "tracking_plan.xlsx");
    difyForm.append("user", "qa-agent-web-user");

    const apiUrl = process.env.DIFY_API_URL || "https://api.dify.ai/v1";
    const res = await fetch(`${apiUrl}/files/upload`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.DIFY_API_KEY}`,
      },
      body: difyForm,
    });

    const data = await res.json();
    if (!res.ok) {
      return NextResponse.json(
        { error: data.message || "File upload failed" },
        { status: res.status }
      );
    }

    return NextResponse.json({ id: data.id, name: data.name });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Upload error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
