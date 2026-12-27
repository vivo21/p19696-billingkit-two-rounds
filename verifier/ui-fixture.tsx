// jsdom 判分夹具：fetch 全桩 + 路由匹配。前端用例不打真实 HTTP，
// 断言的是 TASK.md §3.7 的 testid 与文案契约——组件拿到什么数据、发什么请求、渲染什么。
export interface Route {
  method: string;
  match: RegExp;
  reply: (url: string) => { status: number; json: unknown };
}

export interface Call {
  method: string;
  url: string;
}

export function installFetch(routes: Route[]): Call[] {
  const calls: Call[] = [];
  const stub = (async (input: unknown, init?: { method?: string }) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, url });
    for (const r of routes) {
      if (r.method === method && r.match.test(url)) {
        const { status, json } = r.reply(url);
        return new Response(JSON.stringify(json), {
          status,
          headers: { "content-type": "application/json" },
        });
      }
    }
    return new Response(JSON.stringify({ error: "NOT_FOUND", message: "桩外路径" }), { status: 404 });
  }) as unknown as typeof fetch;
  globalThis.fetch = stub;
  return calls;
}