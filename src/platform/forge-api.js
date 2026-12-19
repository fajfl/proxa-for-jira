import api, { assumeTrustedRoute } from "@forge/api";

// Every call runs as the user who invoked the tool or opened the page, so Proxa never returns more than
// that user may already see. Paths are fixed strings plus validated keys/ids (see sources/*.js).
function adapter(request, product) {
  const send = async (path, method, body) => {
    const init = { method, headers: { Accept: "application/json" } };
    if (body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const res = await request(assumeTrustedRoute(path), init);
    if (res.status === 404) throw new Error(`Not found in ${product}, or you do not have permission to see it.`);
    if (res.status === 403) throw new Error(`${product} refused this request for your account (403).`);
    if (!res.ok) throw new Error(`${product} returned ${res.status} for ${path.split("?")[0]}`);
    if (res.status === 204) return {};
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  };
  return {
    getJson: (path) => send(path, "GET"),
    postJson: (path, body) => send(path, "POST", body),
    putJson: (path, body) => send(path, "PUT", body),
  };
}

export const forgeJira = () => adapter((r, i) => api.asUser().requestJira(r, i), "Jira");
export const forgeConfluence = () => adapter((r, i) => api.asUser().requestConfluence(r, i), "Confluence");

/** True when the current user is a Jira administrator (used to guard policy changes and the access log). */
export async function isJiraAdmin(jira = forgeJira()) {
  try {
    const res = await jira.getJson("/rest/api/3/mypermissions?permissions=ADMINISTER");
    return Boolean(res?.permissions?.ADMINISTER?.havePermission);
  } catch {
    return false;
  }
}
