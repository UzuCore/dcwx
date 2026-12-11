export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    if (pathname === "/health") {
      return new Response(request.method === "HEAD" ? null : JSON.stringify({ status: "ok" }), {
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    }
    if (pathname !== "/") return new Response("Not Found", { status: 404 });
    return new Response(request.method === "HEAD" ? null : "Hello World!", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
