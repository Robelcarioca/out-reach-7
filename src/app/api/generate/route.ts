import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  try {
    const { prompt, geminiKey, geminiModel, maxTokens } = await req.json();

    if (!geminiKey) {
      return NextResponse.json({ error: 'Gemini API key is missing' }, { status: 400 });
    }
    if (!prompt) {
      return NextResponse.json({ error: 'Prompt is missing' }, { status: 400 });
    }

    const model = geminiModel || 'gemini-2.5-flash';
    const url   = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

    const geminiRes = await fetch(url, {
      method:  'POST',
      headers: {
        'Content-Type':   'application/json',
        'x-goog-api-key': geminiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: maxTokens || 600,
          temperature:     0.85,
        },
      }),
    });

    if (!geminiRes.ok) {
      const errBody = await geminiRes.json().catch(() => ({}));
      const msg = (errBody as any)?.error?.message || `Gemini returned ${geminiRes.status}`;
      return NextResponse.json({ error: msg }, { status: geminiRes.status });
    }

    const data = await geminiRes.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';

    if (!text) {
      return NextResponse.json({ error: 'Gemini returned empty response' }, { status: 500 });
    }

    return NextResponse.json({ text });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Unknown error' }, { status: 500 });
  }
}
