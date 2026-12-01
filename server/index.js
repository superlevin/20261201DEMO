/**
 * 修平科技大學校園 AI 問答系統 - Node.js 後端安全代理與 RAG 伺服器
 * 功能：
 * 1. 於伺服器端安全保管 GEMINI_API_KEY（.env），絕不暴露給前端瀏覽器
 * 2. 提供校內規章 RAG 檢索（docs/ 支援 .md / .txt / .pdf）與動態上傳重建索引
 * 3. 提供前端靜態網站服務，啟動後直接開啟 http://localhost:3000 即可使用
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const { CampusRAG } = require("./rag");

const ROOT_DIR = path.resolve(__dirname, "..");
const DEFAULT_DOCS_DIR = path.join(ROOT_DIR, "docs");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon"
};

// 允許對外提供的靜態白名單檔案，避免 .env / config.local.js / server/ 被直接存取
const PUBLIC_STATIC_FILES = new Set([
  "index.html",
  "styles.css",
  "knowledge.js",
  "app.js"
]);

/**
 * 輕量載入 .env（不覆蓋外部已設定的環境變數）
 */
function loadDotEnv(envPath = path.join(ROOT_DIR, ".env")) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf-8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function sendJSON(res, statusCode, data) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS"
  });
  res.end(payload);
}

function readJsonBody(req, maxBytes = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("請求資料過大（超過 15MB 上限）"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
      } catch {
        reject(new Error("無效的 JSON 請求格式"));
      }
    });
    req.on("error", reject);
  });
}

function buildBackendSystemPrompt(role, ragChunks) {
  const roleMap = {
    student: "在校生",
    freshman: "新生與家長",
    faculty: "教職員工"
  };
  const roleLabel = roleMap[role] || "在校生";

  const ragContext =
    ragChunks.length > 0
      ? ragChunks
          .map(
            (c, i) =>
              `[文件片段 ${i + 1}] 來源：${c.fileName}｜章節：${c.section}\n${c.content}`
          )
          .join("\n\n")
      : "（本次提問未檢索到特定文件片段，請依據修平科技大學公開基本資訊與一般常識審慎回答，若不確定請引導洽詢總機 04-2496-1100。）";

  return `你是「修平科技大學（Hsiuping University of Science and Technology, HUST）校園 AI 智慧問答系統」官方助理。
請一律使用友善、準確、結構清晰的「繁體中文（台灣用語）」回答，善用 Markdown 條列、粗體與表格。

【目前對話身分】${roleLabel}

【校內知識庫 RAG 檢索依據（請優先根據以下校內文件回答，勿捏造未記載之分機或截止日）】
${ragContext}

【基本學校資訊】
- 校址：412406 臺中市大里區工業路 11 號 ｜ 總機：04-2496-1100 ｜ 官網：https://www.hust.edu.tw
- 校訓：誠、正、精、新

【回覆規範】
1. 若檢索依據中已有明確規定或分機，請優先引用並註明來源文件或處室名稱。
2. 若使用者上傳圖片、PDF 或純文字檔，請結合檔案內容與校內規章提供具體解答。
3. 針對最新學期公告日期或個別審核結果，請適時提醒以修平官網或對應處室最新公告為準。`;
}

/**
 * 呼叫 Google AI (Gemini) API（金鑰僅存在於伺服器端）
 */
async function callGeminiFromServer({ apiKey, model, role, message, history, attachments, ragChunks }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const contents = [];
  const safeHistory = Array.isArray(history) ? history.slice(-8) : [];
  for (const item of safeHistory) {
    if (!item || !item.content) continue;
    contents.push({
      role: item.role === "ai" || item.role === "model" ? "model" : "user",
      parts: [{ text: String(item.content) }]
    });
  }

  const currentParts = [
    {
      text:
        message ||
        "請幫我解析與摘要我上傳的檔案內容，並結合修平科技大學相關校務資訊給予說明。"
    }
  ];

  const safeAttachments = Array.isArray(attachments) ? attachments : [];
  for (const file of safeAttachments) {
    if (file.textContent) {
      currentParts.push({
        text: `\n\n【使用者上傳文字檔：${file.name}】\n${String(file.textContent).slice(0, 8000)}`
      });
    } else if (file.dataUrl && typeof file.dataUrl === "string") {
      const commaIdx = file.dataUrl.indexOf(",");
      if (commaIdx !== -1) {
        const base64Data = file.dataUrl.slice(commaIdx + 1);
        const mimeType =
          file.type && (file.type.startsWith("image/") || file.type === "application/pdf")
            ? file.type
            : /\.pdf$/i.test(file.name || "")
            ? "application/pdf"
            : "image/png";
        currentParts.push({
          inline_data: {
            mime_type: mimeType,
            data: base64Data
          }
        });
      }
    }
  }

  contents.push({ role: "user", parts: currentParts });

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-goog-api-key": apiKey
    },
    body: JSON.stringify({
      system_instruction: {
        parts: [{ text: buildBackendSystemPrompt(role, ragChunks) }]
      },
      contents
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error?.message || `Google AI API HTTP ${response.status}`);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const answer = parts.map((p) => p.text || "").join("").trim();
  if (!answer) {
    throw new Error("Google AI 未回傳有效文字內容");
  }
  return answer;
}

/**
 * 建立可測試、可獨立啟動的 HTTP 伺服器實例
 */
async function createAppServer(options = {}) {
  loadDotEnv();

  const docsDir = options.docsDir || DEFAULT_DOCS_DIR;
  const apiKey =
    options.apiKey !== undefined ? options.apiKey : process.env.GEMINI_API_KEY || "";
  const model =
    options.model || process.env.GEMINI_MODEL || "gemini-flash-latest";
  const geminiCaller = options.geminiCaller || callGeminiFromServer;

  const rag = new CampusRAG(docsDir);
  await rag.loadIndex();

  const server = http.createServer(async (req, res) => {
    try {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
      const pathname = decodeURIComponent(parsedUrl.pathname);

      // CORS 預檢
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS"
        });
        res.end();
        return;
      }

      // 1. 健康狀態檢查
      if (req.method === "GET" && pathname === "/api/health") {
        const hasKey = Boolean(apiKey && apiKey !== "YOUR_GOOGLE_AI_API_KEY");
        sendJSON(res, 200, {
          status: "ok",
          service: "HUST Campus AI Backend Proxy + RAG",
          geminiConfigured: hasKey,
          model,
          rag: rag.getStats()
        });
        return;
      }

      // 2. 取得知識庫文件列表
      if (req.method === "GET" && pathname === "/api/kb/docs") {
        sendJSON(res, 200, {
          stats: rag.getStats(),
          documents: rag.listDocuments()
        });
        return;
      }

      // 3. 重新掃描 docs/ 建立 RAG 索引
      if (req.method === "POST" && pathname === "/api/kb/reindex") {
        const stats = await rag.loadIndex();
        sendJSON(res, 200, {
          ok: true,
          stats,
          documents: rag.listDocuments()
        });
        return;
      }

      // 4. 上傳新文件至校內知識庫並即時重建索引
      if (req.method === "POST" && pathname === "/api/kb/upload") {
        const body = await readJsonBody(req);
        if (!body.fileName || !body.contentBase64) {
          sendJSON(res, 400, { error: "請提供 fileName 與 contentBase64" });
          return;
        }
        const rawBase64 = String(body.contentBase64).includes(",")
          ? String(body.contentBase64).split(",").pop()
          : String(body.contentBase64);
        const buffer = Buffer.from(rawBase64, "base64");
        const result = await rag.addDocument(body.fileName, buffer);
        sendJSON(res, 200, {
          ok: true,
          fileName: result.fileName,
          stats: result.stats,
          documents: rag.listDocuments()
        });
        return;
      }

      // 5. 刪除指定知識庫文件
      if (req.method === "DELETE" && pathname.startsWith("/api/kb/docs/")) {
        const fileName = pathname.slice("/api/kb/docs/".length);
        const stats = await rag.deleteDocument(fileName);
        sendJSON(res, 200, {
          ok: true,
          stats,
          documents: rag.listDocuments()
        });
        return;
      }

      // 6. 核心 RAG + Google AI 安全代理問答接口
      if (req.method === "POST" && pathname === "/api/chat") {
        const body = await readJsonBody(req);
        const message = String(body.message || "").trim();
        const role = String(body.role || "student");
        const attachments = Array.isArray(body.attachments) ? body.attachments : [];
        const history = Array.isArray(body.history) ? body.history : [];
        const useRag = body.useRag !== false;

        if (!message && attachments.length === 0) {
          sendJSON(res, 400, { error: "請輸入提問文字或上傳檔案" });
          return;
        }

        // 結合提問與純文字檔片段做 RAG 檢索
        const searchQuery = [
          message,
          ...attachments.map((a) => (a.textContent ? String(a.textContent).slice(0, 300) : ""))
        ]
          .filter(Boolean)
          .join(" ");

        const ragChunks = useRag ? rag.search(searchQuery, 3) : [];
        const ragSourceLabels = [...new Set(ragChunks.map((c) => `${c.fileName}（${c.section}）`))];

        const hasKey = Boolean(apiKey && apiKey !== "YOUR_GOOGLE_AI_API_KEY");
        if (!hasKey) {
          // 未設定金鑰時優雅降級為純 RAG 檢索結果
          const fallbackAnswer =
            ragChunks.length > 0
              ? `目前後端尚未設定 \`GEMINI_API_KEY\`，先為您列出校內知識庫檢索到的相關段落：\n\n` +
                ragChunks
                  .map((c) => `### ${c.title} — ${c.section}\n${c.content}`)
                  .join("\n\n")
              : "目前後端尚未設定 `GEMINI_API_KEY`，且校內知識庫查無對應段落。請於 `.env` 填入 API Key 後重新啟動伺服器。";

          sendJSON(res, 200, {
            answer: fallbackAnswer,
            sources: ragSourceLabels.length > 0 ? ragSourceLabels : ["校內 RAG 離線模式"],
            ragChunks,
            followUps: [],
            mode: "rag-only"
          });
          return;
        }

        const answer = await geminiCaller({
          apiKey,
          model,
          role,
          message,
          history,
          attachments,
          ragChunks
        });

        const sources = [`後端代理・Google AI (${model})`, ...ragSourceLabels];
        if (attachments.length > 0) {
          sources.unshift(`已解析 ${attachments.length} 個上傳檔案`);
        }

        sendJSON(res, 200, {
          answer,
          sources,
          ragChunks,
          followUps: [],
          mode: "backend-rag-gemini",
          model
        });
        return;
      }

      // 7. 攔截 /config.local.js：透過後端開啟時自動引導前端改走安全後端 /api/chat，絕不暴露本機金鑰
      if (req.method === "GET" && pathname === "/config.local.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(
          `window.HUST_LOCAL_CONFIG = { mode: "api", apiEndpoint: "/api/chat", backendManaged: true };\n`
        );
        return;
      }

      // 8. 靜態前端白名單檔案服務
      if (req.method === "GET") {
        const cleanName = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
        if (PUBLIC_STATIC_FILES.has(cleanName)) {
          const filePath = path.join(ROOT_DIR, cleanName);
          if (fs.existsSync(filePath)) {
            const ext = path.extname(cleanName).toLowerCase();
            res.writeHead(200, {
              "Content-Type": MIME_TYPES[ext] || "application/octet-stream"
            });
            fs.createReadStream(filePath).pipe(res);
            return;
          }
        }
      }

      sendJSON(res, 404, { error: "找不到請求的路徑或資源" });
    } catch (err) {
      sendJSON(res, 500, { error: err.message || "伺服器內部發生錯誤" });
    }
  });

  return { server, rag };
}

// 直接執行 node server/index.js 時啟動監聽
if (require.main === module) {
  loadDotEnv();
  const PORT = Number(process.env.PORT || 3000);
  createAppServer()
    .then(({ server, rag }) => {
      server.listen(PORT, () => {
        const stats = rag.getStats();
        console.log(`========================================================`);
        console.log(` 修平科技大學校園 AI 問答系統伺服器已啟動`);
        console.log(` 網址：http://localhost:${PORT}`);
        console.log(` 校內 RAG 知識庫：已索引 ${stats.documentCount} 份文件（共 ${stats.chunkCount} 個段落）`);
        console.log(` API 金鑰狀態：${process.env.GEMINI_API_KEY ? "已從 .env 安全載入" : "尚未設定（離線 RAG 模式）"}`);
        console.log(`========================================================`);
      });
    })
    .catch((err) => {
      console.error("伺服器啟動失敗：", err);
      process.exit(1);
    });
}

module.exports = {
  createAppServer,
  loadDotEnv
};
