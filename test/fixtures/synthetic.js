// Synthetic, obviously fake values only. Built by concatenation so secret scanners don't flag the repo.
export const FAKE = {
  dbPassword: "demo_secret_123",
  apiKey: "example_test_key",
  github: "ghp_" + "FAKE0fake1FAKE2fake3FAKE4fake5FAKE6f",
  aws: "AKIA" + "FAKEFAKEFAKE0000",
  pgPassword: "FakePw_" + "2026",
  atlassian: "ATATT3x" + "FfGF0FAKEfakeFAKEfake0123456789FAKEfakeFAKEfake0123456789abcd=AB12CD34",
  jwt: "eyJ" + "hbGciOiJIUzI1NiJ9" + ".eyJ" + "zdWIiOiJkZW1vLXVzZXIifQ" + ".FAKEsignatureFAKE123",
  zhPassword: "Tw!Fake2026x",
  slack: "xoxb-" + "000000000000-FAKEFAKEFAKEfakefake",
};

const p = (...content) => ({ type: "paragraph", content });
const t = (text) => ({ type: "text", text });
const br = { type: "hardBreak" };
const code = (text) => ({ type: "codeBlock", attrs: { language: "bash" }, content: [t(text)] });
const doc = (...content) => ({ type: "doc", version: 1, content });

export const PG_URI = "postgres://app:" + FAKE.pgPassword + "@db.staging.internal:5432/orders";

export const DEV_128 = {
  issue: {
    key: "DEV-128",
    fields: {
      summary: "Database connection fails on staging after deploy",
      status: { name: "In Progress" },
      issuetype: { name: "Bug" },
      priority: { name: "High" },
      assignee: { accountId: "557058:Mei-Lin", displayName: "Mei Lin" },
      reporter: { accountId: "557058:Alex-Chen", displayName: "Alex Chen" },
      labels: ["staging", "database"],
      created: "2026-12-10T09:00:00.000+0800",
      updated: "2026-12-11T14:00:00.000+0800",
      description: doc(
        p(t("Database authentication failed after the 12/10 deploy. Error: FATAL: password authentication failed for user \"app\".")),
        p(t("Current .env on the staging box:")),
        code(`DB_HOST=db.staging.internal\nDB_PASSWORD=${FAKE.dbPassword}\nAPI_KEY=${FAKE.apiKey}\nDATABASE_URL=${PG_URI}`),
        p(t("Please investigate the connection settings. Build id 3f2a9c1e-7b4d-4e8f-9a0b-1c2d3e4f5a6b, commit 9f8e7d6c5b4a39281706f5e4d3c2b1a098765432.")),
      ),
    },
  },
  comments: [
    { author: { accountId: "557058:Mei-Lin", displayName: "Mei Lin" }, created: "2026-12-11T10:00:00.000+0800",
      body: doc(p(t("CI also uses the GitHub token "), t(FAKE.github), t(" and AWS key "), t(FAKE.aws), t("."))) },
    { author: { accountId: "557058:Alex-Chen", displayName: "Alex Chen" }, created: "2026-12-11T11:00:00.000+0800",
      body: doc(p(t(`Same DB password as before: DB_PASSWORD=${FAKE.dbPassword}`), br, t("Docs: https://wiki.example.com/runbooks/db-auth"))) },
  ],
};

export const SUP_42 = {
  issue: {
    key: "SUP-42",
    fields: {
      summary: "Customer cannot log in to admin console",
      status: { name: "Waiting for support" },
      issuetype: { name: "Support" },
      priority: { name: "Medium" },
      assignee: null,
      reporter: { accountId: "557058:Customer-Success", displayName: "Customer Success" },
      labels: [],
      description: doc(
        p(t("客戶說後台登入失敗。")),
        p(t(`帳號 admin，密碼：${FAKE.zhPassword}`)),
        p(t(`They also pasted our Jira automation token: ${FAKE.atlassian}`)),
        p(t(`Session header: Authorization: Bearer ${FAKE.jwt}`)),
      ),
    },
  },
  comments: [],
};

export const CLEAN_7 = {
  issue: {
    key: "WEB-7",
    fields: {
      summary: "Button alignment off on pricing page",
      status: { name: "To Do" },
      issuetype: { name: "Task" },
      description: doc(
        p(t("The Subscribe button is 4px lower than the others in Safari 18.")),
        p(t("Password policy reminder: passwords must be rotated every 90 days and do not share them. Example: password: changeme")),
        p(t("Trace id 3f2a9c1e-7b4d-4e8f-9a0b-1c2d3e4f5a6b; see https://example.com/pricing?ref=footer")),
      ),
    },
  },
  comments: [],
};

export const FAKE_PEM = "-----BEGIN " + "RSA PRIVATE KEY-----\nMIIFAKEFAKEFAKEfakefakefake0123456789FAKEFAKE\nFAKEfakeFAKEfake==\n-----END " + "RSA PRIVATE KEY-----";

export const OPS_9 = {
  issue: {
    key: "OPS-9",
    fields: {
      summary: "Deploy key for the build agents",
      status: { name: "Done" },
      issuetype: { name: "Task" },
      description: doc(p(t("Key used by the old build agents:")), code(FAKE_PEM)),
    },
  },
  comments: [],
};

// Confluence v2 page objects: body.atlas_doc_format.value is a JSON string.
const page = (id, title, adf, extra = {}) => ({
  id, title, status: "current", spaceId: "98304", authorId: "557058:demo-author-mei", version: { number: 3, createdAt: "2026-12-09T08:00:00.000Z", authorId: "557058:demo-author-mei" },
  body: { atlas_doc_format: { value: JSON.stringify(adf), representation: "atlas_doc_format" } }, ...extra,
});

export const RUNBOOK_PAGE = page("65601", "Staging runbook: database access", doc(
  p(t("Use the shared staging account when the on-call laptop has no SSO.")),
  code(`psql "${PG_URI}"\nexport SLACK_BOT=${FAKE.slack}`),
  p(t("Ask #platform before rotating anything.")),
));

export const RUNBOOK_COMMENTS = [
  { id: "70001", version: { createdAt: "2026-12-10T08:00:00.000Z", authorId: "557058:demo-author-sam" }, body: { atlas_doc_format: { value: JSON.stringify(doc(p(t(`New API key for the reporting job: API_KEY=${FAKE.apiKey}`)))) } } },
];

export const CLEAN_PAGE = page("65602", "Team offsite agenda", doc(p(t("Day 1: roadmap review. Day 2: hack day."))));
