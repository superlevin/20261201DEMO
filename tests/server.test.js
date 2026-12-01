const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createAppServer } = require("../server/index");

async function startTestServer(options = {}) {
  const { server } = await createAppServer(options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test("後端 API：健康檢查、靜態安全白名單、不可存取 .env 與本機金鑰", async () => {
  const srv = await startTestServer({ apiKey: "mock-test-key" });
  try {
    // 1. /api/health
    const healthRes = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, "ok");
    assert.equal(health.geminiConfigured, true);
    assert.ok(health.rag.documentCount >= 5);

    // 2. 靜態首頁與 /config.local.js 安全覆寫（絕不外洩金鑰）
    const htmlRes = await fetch(`${srv.baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /修平科技大學/);

    const cfgRes = await fetch(`${srv.baseUrl}/config.local.js`);
    assert.equal(cfgRes.status, 200);
    const cfgText = await cfgRes.text();
    assert.match(cfgText, /backendManaged:\s*true/);
    assert.doesNotMatch(cfgText, /AQ\.Ab8RN6|mock-test-key/);

    // 3. 嘗試讀取 .env 或 server/index.js 必須回傳 404
    const envRes = await fetch(`${srv.baseUrl}/.env`);
    assert.equal(envRes.status, 404);
    const srvCodeRes = await fetch(`${srv.baseUrl}/server/index.js`);
    assert.equal(srvCodeRes.status, 404);
  } finally {
    await srv.close();
  }
});

test("後端 API：/api/chat 結合 RAG 檢索與模擬 AI 回覆，以及無金鑰降級模式", async () => {
  let capturedChunks = [];
  const srv = await startTestServer({
    apiKey: "mock-test-key",
    geminiCaller: async ({ message, ragChunks }) => {
      capturedChunks = ragChunks;
      return `【模擬回覆】已針對「${message}」參考 ${ragChunks.length} 段校內規章回答。`;
    }
  });

  try {
    const res = await fetch(`${srv.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: "請問日間部機械系註冊組分機是多少？",
        role: "student",
        history: []
      })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.mode, "backend-rag-gemini");
    assert.ok(capturedChunks.length > 0);
    assert.ok(data.ragChunks.length > 0);
    assert.match(data.answer, /模擬回覆/);
  } finally {
    await srv.close();
  }

  // 無金鑰時自動降級為 rag-only 模式
  const offlineSrv = await startTestServer({ apiKey: "" });
  try {
    const res = await fetch(`${offlineSrv.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "284 公車在哪裡搭？" })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.mode, "rag-only");
    assert.match(data.answer, /284/);
  } finally {
    await offlineSrv.close();
  }
});

test("後端 API：/api/kb/upload 上傳新規章後可即時檢索並支援刪除", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hust-api-kb-"));
  const srv = await startTestServer({ docsDir: tmpDir, apiKey: "" });
  try {
    const text = "# 暑修補助辦法\n\n## 申請條件\n凡設籍臺中市大里區學生修習暑修課程可向教務處申請專款補助。";
    const uploadRes = await fetch(`${srv.baseUrl}/api/kb/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileName: "暑修補助辦法.md",
        contentBase64: Buffer.from(text, "utf-8").toString("base64")
      })
    });
    assert.equal(uploadRes.status, 200);
    const uploaded = await uploadRes.json();
    assert.equal(uploaded.ok, true);
    assert.equal(uploaded.stats.documentCount, 1);

    const chatRes = await fetch(`${srv.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "大里區學生暑修專款補助怎麼申請？" })
    });
    const chatData = await chatRes.json();
    assert.equal(chatData.ragChunks.length, 1);
    assert.equal(chatData.ragChunks[0].fileName, "暑修補助辦法.md");

    const delRes = await fetch(
      `${srv.baseUrl}/api/kb/docs/${encodeURIComponent("暑修補助辦法.md")}`,
      { method: "DELETE" }
    );
    assert.equal(delRes.status, 200);
    const delData = await delRes.json();
    assert.equal(delData.stats.documentCount, 0);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
