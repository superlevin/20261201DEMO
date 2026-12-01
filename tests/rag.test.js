const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { CampusRAG, sanitizeFileName } = require("../server/rag");

const REAL_DOCS_DIR = path.resolve(__dirname, "..", "docs");

test("RAG 能正確載入 docs/ 內 5 份修平校園規章並切分段落", async () => {
  const rag = new CampusRAG(REAL_DOCS_DIR);
  const stats = await rag.loadIndex();
  assert.ok(stats.documentCount >= 5, `預期至少 5 份文件，實際為 ${stats.documentCount}`);
  assert.ok(stats.chunkCount >= 12, `預期至少 12 個段落，實際為 ${stats.chunkCount}`);
});

test("RAG 中文檢索能精準命中交通公車、就學貸款、宿舍與選課扣考", async () => {
  const rag = new CampusRAG(REAL_DOCS_DIR);
  await rag.loadIndex();

  const busHits = rag.search("從台中火車站搭 284 公車怎麼去修平", 3);
  assert.ok(busHits.length > 0);
  assert.equal(busHits[0].fileName, "04-校園交通與環境導覽.md");

  const loanHits = rag.search("學雜費減免和就學貸款同時辦理順序分機", 3);
  assert.ok(loanHits.length > 0);
  assert.equal(loanHits[0].fileName, "02-學生宿舍與生活輔導.md");

  const examHits = rag.search("單科缺曠課太多會不會被期末扣考", 3);
  assert.ok(examHits.length > 0);
  assert.equal(examHits[0].fileName, "01-學則與選課規章.md");

  const wifiHits = rag.search("忘記入口網密碼或校園 eduroam Wi-Fi 怎麼連", 3);
  assert.ok(wifiHits.length > 0);
  assert.equal(wifiHits[0].fileName, "05-圖書資訊與校園網路.md");
});

test("RAG 支援動態新增與刪除文件並即時更新索引", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hust-rag-test-"));
  try {
    const rag = new CampusRAG(tmpDir);
    await rag.loadIndex();
    assert.equal(rag.getStats().documentCount, 0);

    const sampleMd = Buffer.from(
      "# 2026 校慶活動公告\n\n## 園遊會時間\n修平校慶園遊會將於 12 月 20 日於大草坪舉行，憑學生證可領取折價券。",
      "utf-8"
    );
    await rag.addDocument("校慶公告.md", sampleMd);

    const hits = rag.search("校慶園遊會什麼時候舉行折價券", 2);
    assert.ok(hits.length > 0);
    assert.equal(hits[0].fileName, "校慶公告.md");
    assert.match(hits[0].content, /12 月 20 日/);

    await rag.deleteDocument("校慶公告.md");
    assert.equal(rag.getStats().documentCount, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("sanitizeFileName 能阻擋不允許副檔名與路徑穿越", () => {
  assert.equal(sanitizeFileName("../../secret.md"), "secret.md");
  assert.throws(() => sanitizeFileName("hack.exe"));
  assert.throws(() => sanitizeFileName(".env"));
});
