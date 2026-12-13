export class PayloadTooLargeError extends Error {
  public readonly maxSize: number;
  constructor(maxSize: number) {
    super(`Request body exceeds maximum size of ${maxSize} bytes`);
    this.name = "PayloadTooLargeError";
    this.maxSize = maxSize;
  }
}

export class InvalidJsonError extends Error {
  constructor(message: string = "Invalid JSON in request body") {
    super(message);
    this.name = "InvalidJsonError";
  }
}

export const DEFAULT_MAX_BODY_SIZE = 100_000;

export async function readJsonBodyWithLimit<T = unknown>(req: Request, maxSize = DEFAULT_MAX_BODY_SIZE): Promise<T> {
  if (!req.body) throw new Error("Request body is missing or not readable");
  const text = await readTextBodyWithLimit(req, maxSize);
  if (!text) throw new InvalidJsonError("Request body is empty");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new InvalidJsonError("Request body is not valid JSON");
  }
}

// Count bytes before decoding, including chunked requests with no Content-Length.
// Streaming the decoder keeps split UTF-8 sequences intact without a second copy of the body.
export async function readTextBodyWithLimit(req: Request, maxSize: number): Promise<string> {
  const reader = req.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let totalSize = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalSize += value.length;
      if (totalSize > maxSize) {
        await reader.cancel("Body too large");
        throw new PayloadTooLargeError(maxSize);
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  return text;
}
