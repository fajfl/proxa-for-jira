// In-memory stand-in for the Jira REST API, used by tests and the local demo.
export function fakeJira(issues, { admin = false, failPut = false } = {}) {
  const byKey = Object.fromEntries(structuredClone(issues).map((x) => [x.issue.key, x]));
  const calls = [];
  let nextId = 1000;
  const find = (path) => {
    const m = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)(\/comment)?(?:\/([^/?]+))?/);
    const item = m && byKey[decodeURIComponent(m[1])];
    if (!item) throw new Error("Not found in Jira, or you do not have permission to see it.");
    return { m, item };
  };
  const withIds = (item) => item.comments.forEach((c, i) => { c.id ??= String(i + 1); });
  return {
    calls,
    byKey,
    async getJson(path) {
      calls.push(["GET", path]);
      if (path.startsWith("/rest/api/3/mypermissions")) return { permissions: { ADMINISTER: { havePermission: admin } } };
      if (path.startsWith("/rest/api/3/issue/createmeta/")) return { issueTypes: [{ id: "10001", name: "Bug" }, { id: "10002", name: "Task" }, { id: "10003", name: "Sub-task", subtask: true }] };
      const { m, item } = find(path);
      withIds(item);
      return m[2] ? { comments: [...item.comments].reverse() } : item.issue; // API returns newest first with orderBy=-created
    },
    async postJson(path, body) {
      calls.push(["POST", path, body]);
      if (path === "/rest/api/3/search/jql") {
        const proj = body.jql.match(/project\s*=\s*(\w+)/i)?.[1];
        const list = Object.values(byKey).filter((x) => !proj || x.issue.key.startsWith(proj + "-")).slice(0, body.maxResults);
        return {
          issues: list.map((x) => ({ ...x.issue, fields: { ...x.issue.fields, comment: { comments: x.comments } } })),
          isLast: true,
        };
      }
      if (path === "/rest/api/3/issue") {
        const key = `${body.fields.project.key}-${nextId++}`;
        byKey[key] = { issue: { key, fields: { ...body.fields, status: { name: "To Do" } } }, comments: [] };
        return { key, id: String(nextId) };
      }
      if (path === "/rest/api/3/issueLink") return {};
      if (path.endsWith("/comment")) { find(path).item.comments.push(structuredClone(body)); return {}; }
      throw new Error(`unexpected POST ${path}`);
    },
    async putJson(path, body) {
      calls.push(["PUT", path, body]);
      if (failPut) throw new Error("Jira refused this request for your account (403).");
      const { m, item } = find(path);
      if (m[2]) {
        withIds(item);
        const c = item.comments.find((x) => x.id === decodeURIComponent(m[3]));
        if (!c) throw new Error("no comment");
        c.body = body.body;
      } else Object.assign(item.issue.fields, body.fields);
      return {};
    },
  };
}
