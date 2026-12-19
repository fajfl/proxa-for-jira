// In-memory stand-in for the Confluence REST API (v2 pages, v1 CQL search).
export function fakeConfluence(pages, commentsById = {}) {
  const calls = [];
  const byId = Object.fromEntries(pages.map((p) => [p.id, p]));
  const textOf = (p) => JSON.parse(p.body.atlas_doc_format.value).content.flatMap((n) => n.content ?? []).map((n) => n.text ?? "").join(" ");
  return {
    calls,
    async getJson(path) {
      calls.push(["GET", path]);
      let m = path.match(/^\/wiki\/api\/v2\/pages\/(\d+)\/footer-comments/);
      if (m) return { results: commentsById[m[1]] ?? [] };
      m = path.match(/^\/wiki\/api\/v2\/pages\/(\d+)/);
      if (m) {
        if (!byId[m[1]]) throw new Error("Not found in Confluence, or you do not have permission to see it.");
        return byId[m[1]];
      }
      if (path.startsWith("/wiki/api/v2/pages?")) {
        const cursor = new URLSearchParams(path.split("?")[1]).get("cursor");
        const start = cursor ? Number(cursor) : 0;
        const slice = pages.slice(start, start + 1); // one per page so tests exercise the cursor
        const more = start + 1 < pages.length;
        return { results: slice, _links: more ? { next: `/wiki/api/v2/pages?cursor=${start + 1}&limit=25` } : {} };
      }
      if (path.startsWith("/wiki/rest/api/search?")) {
        return { results: pages.map((p) => ({ content: { id: p.id, type: "page", title: p.title }, title: p.title, excerpt: `@@@hl@@@${textOf(p).slice(0, 120)}@@@endhl@@@` })) };
      }
      throw new Error(`unexpected GET ${path}`);
    },
  };
}
