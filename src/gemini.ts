import { abortError, checkAborted } from './git';
import type { Settings } from './types';

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined;
}

function httpError(status: number, payload: unknown): Error {
  const details = record(record(payload)?.error);
  const reasonText = JSON.stringify(details ?? {}).toLowerCase();
  if (status === 400 && /api.?key|api_key|key_invalid/.test(reasonText)) return new Error('Gemini rejected the API key. Run “CommitLore: Set Gemini API Key” to replace it.');
  if (status === 400) return new Error('Gemini rejected the request (400). Check the model ID, temperature, token limit, and API key in CommitLore settings.');
  if (status === 401) return new Error('Gemini authentication failed (401). Set a valid Gemini API key.');
  if (status === 403) return new Error('Gemini access was denied (403). Check your API key restrictions, model access, project permissions, and regional availability.');
  if (status === 404) return new Error('Gemini model not found (404). Choose a currently available model in commitLore.model.');
  if (status === 429) return new Error('Gemini rate limit or quota was hit (429). Wait before retrying, or check your Google AI Studio quota and billing.');
  if (status >= 500) return new Error(`Gemini is temporarily unavailable (${status}). Try again shortly.`);
  return new Error(`Gemini request failed (HTTP ${status}). Check your Google AI Studio project.`);
}

export function cleanMessage(text: string): string {
  let value = text.trim();
  for (let pass = 0; pass < 3; pass++) {
    value = value.replace(/^\uFEFF/, '').trim();
    const fenced = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(value);
    if (fenced?.[1] !== undefined) value = fenced[1].trim();
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'") || (first === '“' && last === '”')) value = value.slice(1, -1).trim();
  }
  return value.replace(/\r\n/g, '\n');
}

export function extractMessage(payload: unknown): string {
  const response = record(payload);
  const feedback = record(response?.promptFeedback);
  if (typeof feedback?.blockReason === 'string' && feedback.blockReason !== 'BLOCK_REASON_UNSPECIFIED') {
    throw new Error('Gemini blocked the supplied context. Review the staged changes or try a smaller set of files.');
  }
  const candidates = response?.candidates;
  const candidate = record(Array.isArray(candidates) ? candidates[0] : undefined);
  if (candidate?.finishReason === 'MAX_TOKENS') throw new Error('Gemini reached the output token limit. Increase commitLore.maxOutputTokens and try again.');
  if (typeof candidate?.finishReason === 'string' && candidate.finishReason !== 'STOP') {
    throw new Error('Gemini could not complete the message or blocked its response. Review the staged context and try again.');
  }
  const parts = record(candidate?.content)?.parts;
  const text = Array.isArray(parts) ? parts.map(part => {
    const item = record(part);
    return item?.thought !== true && typeof item?.text === 'string' ? item.text : '';
  }).join('') : '';
  const message = cleanMessage(text);
  if (!message) throw new Error('Gemini returned an empty response. Try again or choose another model.');
  return message;
}

export async function generateMessage(apiKey: string, settings: Settings, system: string, prompt: string, signal: AbortSignal): Promise<string> {
  checkAborted(signal);
  const model = settings.model.trim().replace(/^models\//, '');
  if (!/^[a-zA-Z0-9._-]+$/.test(model)) throw new Error('Invalid Gemini model ID. Use an ID such as gemini-3.5-flash-lite.');
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) controller.abort();
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 90_000);
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: settings.temperature, maxOutputTokens: settings.maxOutputTokens },
      }),
    });
    let payload: unknown;
    try { payload = await response.json(); } catch {
      if (controller.signal.aborted) throw abortError();
      if (!response.ok) throw httpError(response.status, undefined);
      throw new Error('Gemini returned an unreadable response. Try again shortly.');
    }
    if (!response.ok) throw httpError(response.status, payload);
    checkAborted(signal);
    return extractMessage(payload);
  } catch (error) {
    if (signal.aborted) throw abortError();
    if (timedOut) throw new Error('Gemini did not respond within 90 seconds. Check your connection and try again.');
    if (error instanceof TypeError) throw new Error('Could not reach Gemini. Check your internet connection, VPN, proxy, or firewall.');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}
