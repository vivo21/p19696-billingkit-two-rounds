/** 统一的错误码与响应封装：状态码是契约的一部分，verifier 逐条断言。 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function ok(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

export function fail(status: number, code: string, message: string): Response {
  return Response.json({ error: code, message }, { status });
}

export function toResponse(e: unknown): Response {
  if (e instanceof ApiError) return fail(e.status, e.code, e.message);
  console.error("[billingkit] 未预期错误", e);
  return fail(500, "INTERNAL", "内部错误");
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError(422, "BAD_JSON", "请求体必须是合法 JSON");
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ApiError(422, "BAD_JSON", "请求体必须是 JSON 对象");
  }
  return raw as Record<string, unknown>;
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
