/**
 * 修平科技大學校園 AI 問答系統 - 校內文件 RAG 檢索模組
 * 支援讀取 docs/ 內之 .md / .txt / .pdf 文件，自動分塊並以中英混合 TF-IDF + BM25 演算法檢索。
 */

const fs = require("fs");
const path = require("path");
const pdfParse = require("pdf-parse/lib/pdf-parse.js");

const ALLOWED_EXTS = new Set([".md", ".txt", ".pdf"]);
const STOP_CHARS = new Set([
  "的", "了", "嗎", "呢", "啊", "吧", "是", "在", "有", "和", "與", "或",
  "我", "你", "您", "他", "她", "它", "們", "這", "那", "哪", "請", "問",
  "想", "要", "會", "能", "可", "以", "嗎", "怎", "麼", "什", "為", "對",
  "於", "及", "之", "也", "都", "就", "很", "最", "被", "把", "給", "到"
]);

/**
 * 將中英文混合文字切分為檢索用 tokens（含英文／數字詞彙 + 中文 2-gram / 3-gram）
 */
function tokenize(text) {
  const normalized = String(text || "").toLowerCase();
  const tokens = [];

  // 1. 擷取英文單字、分機號碼、公車號碼等 ASCII 詞彙
  const asciiMatches = normalized.match(/[a-z0-9#_-]{2,}|[0-9]+/g);
  if (asciiMatches) {
    for (const m of asciiMatches) {
      tokens.push(m);
    }
  }

  // 2. 擷取連續中文片段並建立 2-gram 與 3-gram（對繁體中文問句召回率高）
  const cjkSegments = normalized.match(/[\u4e00-\u9fff]+/g);
  if (cjkSegments) {
    for (const seg of cjkSegments) {
      const cleaned = [...seg].filter((ch) => !STOP_CHARS.has(ch)).join("");
      if (cleaned.length === 1) {
        tokens.push(cleaned);
      } else {
        for (let i = 0; i < cleaned.length - 1; i++) {
          tokens.push(cleaned.slice(i, i + 2));
        }
        for (let i = 0; i < cleaned.length - 2; i++) {
          tokens.push(cleaned.slice(i, i + 3));
        }
      }
      // 保留原始片段的 2-gram 以避免關鍵字（如「在哪裡」「多少」）被過度過濾
      for (let i = 0; i < seg.length - 1; i++) {
        tokens.push(seg.slice(i, i + 2));
      }
    }
  }

  return tokens;
}

function buildTermFreq(tokens) {
  const tf = new Map();
  for (const t of tokens) {
    tf.set(t, (tf.get(t) || 0) + 1);
  }
  return tf;
}

/**
 * 依 Markdown 標題（##）或段落字數將文件切分為語意區塊
 */
function chunkText(rawText, fileName) {
  const clean = String(rawText || "").replace(/\r\n/g, "\n").trim();
  if (!clean) return [];

  const ext = path.extname(fileName).toLowerCase();
  const lines = clean.split("\n");
  let docTitle = path.basename(fileName, ext);

  if (ext === ".md") {
    const h1 = lines.find((l) => /^#\s+/.test(l.trim()));
    if (h1) docTitle = h1.replace(/^#\s+/, "").trim();

    const sections = [];
    let currentSection = "總覽";
    let buffer = [];

    for (const line of lines) {
      if (/^##\s+/.test(line.trim())) {
        if (buffer.join("\n").trim()) {
          sections.push({ section: currentSection, body: buffer.join("\n").trim() });
        }
        currentSection = line.replace(/^##\s+/, "").trim();
        buffer = [];
      } else if (!/^#\s+/.test(line.trim())) {
        buffer.push(line);
      }
    }
    if (buffer.join("\n").trim()) {
      sections.push({ section: currentSection, body: buffer.join("\n").trim() });
    }

    if (sections.length > 0) {
      return sections.map((s, idx) => ({
        id: `${fileName}#${idx}`,
        fileName,
        title: docTitle,
        section: s.section,
        content: s.body
      }));
    }
  }

  // 純文字或 PDF：以 420 字為目標、80 字重疊分塊
  const chunks = [];
  const paragraphs = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  let acc = "";
  let idx = 0;

  for (const para of paragraphs) {
    if ((acc + "\n" + para).length > 460 && acc.length > 0) {
      chunks.push({
        id: `${fileName}#${idx}`,
        fileName,
        title: docTitle,
        section: `第 ${idx + 1} 段`,
        content: acc.trim()
      });
      idx++;
      acc = acc.slice(-80) + "\n" + para;
    } else {
      acc = acc ? `${acc}\n${para}` : para;
    }
  }
  if (acc.trim()) {
    chunks.push({
      id: `${fileName}#${idx}`,
      fileName,
      title: docTitle,
      section: `第 ${idx + 1} 段`,
      content: acc.trim()
    });
  }

  return chunks;
}

/**
 * 清理上傳檔名，防止路徑穿越攻擊
 */
function sanitizeFileName(rawName) {
  const base = path.basename(String(rawName || "")).trim();
  const safe = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  const ext = path.extname(safe).toLowerCase();
  if (!safe || !ALLOWED_EXTS.has(ext)) {
    throw new Error("僅支援上傳 .md、.txt 或 .pdf 格式之校內知識庫文件");
  }
  return safe;
}

class CampusRAG {
  constructor(docsDir) {
    this.docsDir = docsDir;
    this.chunks = [];
    this.documents = [];
    this.idf = new Map();
    this.avgDocLen = 1;
    this.lastIndexedAt = null;
  }

  async loadIndex() {
    if (!fs.existsSync(this.docsDir)) {
      fs.mkdirSync(this.docsDir, { recursive: true });
    }

    const entries = fs.readdirSync(this.docsDir, { withFileTypes: true });
    const files = entries
      .filter((e) => e.isFile() && ALLOWED_EXTS.has(path.extname(e.name).toLowerCase()))
      .map((e) => e.name)
      .sort();

    const allChunks = [];
    const docList = [];

    for (const fileName of files) {
      const fullPath = path.join(this.docsDir, fileName);
      const stat = fs.statSync(fullPath);
      const ext = path.extname(fileName).toLowerCase();

      let rawText = "";
      try {
        if (ext === ".pdf") {
          const dataBuffer = fs.readFileSync(fullPath);
          const parsed = await pdfParse(dataBuffer);
          rawText = parsed.text || "";
        } else {
          rawText = fs.readFileSync(fullPath, "utf-8");
        }
      } catch (err) {
        console.warn(`[RAG] 無法解析文件 ${fileName}:`, err.message);
        continue;
      }

      const fileChunks = chunkText(rawText, fileName);
      for (const ch of fileChunks) {
        const bodyTokens = tokenize(ch.content);
        const titleTokens = tokenize(`${ch.title} ${ch.section}`);
        allChunks.push({
          ...ch,
          bodyLen: Math.max(1, bodyTokens.length),
          bodyTf: buildTermFreq(bodyTokens),
          titleTf: buildTermFreq(titleTokens)
        });
      }

      docList.push({
        fileName,
        ext: ext.slice(1).toUpperCase(),
        sizeBytes: stat.size,
        chunkCount: fileChunks.length,
        updatedAt: stat.mtime.toISOString()
      });
    }

    // 計算 IDF 與平均分段長度（供 BM25 評分使用）
    const df = new Map();
    let totalLen = 0;
    for (const ch of allChunks) {
      totalLen += ch.bodyLen;
      const uniqueTerms = new Set([...ch.bodyTf.keys(), ...ch.titleTf.keys()]);
      for (const term of uniqueTerms) {
        df.set(term, (df.get(term) || 0) + 1);
      }
    }

    const N = Math.max(1, allChunks.length);
    const idf = new Map();
    for (const [term, count] of df.entries()) {
      idf.set(term, Math.log((N - count + 0.5) / (count + 0.5) + 1));
    }

    this.chunks = allChunks;
    this.documents = docList;
    this.idf = idf;
    this.avgDocLen = totalLen / N;
    this.lastIndexedAt = new Date().toISOString();

    return this.getStats();
  }

  /**
   * 檢索與提問最相關的 Top-K 校內規章段落
   */
  search(query, topK = 3) {
    const qTokens = tokenize(query);
    if (qTokens.length === 0 || this.chunks.length === 0) return [];

    const uniqueQueryTerms = [...new Set(qTokens)];
    const k1 = 1.4;
    const b = 0.65;
    const scored = [];

    for (const ch of this.chunks) {
      let score = 0;
      for (const term of uniqueQueryTerms) {
        const termIdf = this.idf.get(term);
        if (!termIdf) continue;

        const tf = ch.bodyTf.get(term) || 0;
        if (tf > 0) {
          const norm = (tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * ch.bodyLen) / this.avgDocLen));
          score += termIdf * norm;
        }

        // 標題／章節命中額外加權
        const titleTf = ch.titleTf.get(term) || 0;
        if (titleTf > 0) {
          score += termIdf * 1.8;
        }
      }

      if (score > 0.6) {
        scored.push({
          fileName: ch.fileName,
          title: ch.title,
          section: ch.section,
          content: ch.content,
          excerpt: ch.content.replace(/\s+/g, " ").slice(0, 140) + (ch.content.length > 140 ? "…" : ""),
          score: Number(score.toFixed(2))
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  async addDocument(rawFileName, buffer) {
    const safeName = sanitizeFileName(rawFileName);
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new Error("檔案內容為空");
    }
    if (buffer.length > 10 * 1024 * 1024) {
      throw new Error("檔案大小不可超過 10MB");
    }
    if (!fs.existsSync(this.docsDir)) {
      fs.mkdirSync(this.docsDir, { recursive: true });
    }
    const targetPath = path.join(this.docsDir, safeName);
    fs.writeFileSync(targetPath, buffer);
    const stats = await this.loadIndex();
    return { fileName: safeName, stats };
  }

  async deleteDocument(rawFileName) {
    const safeName = sanitizeFileName(rawFileName);
    const targetPath = path.join(this.docsDir, safeName);
    if (!fs.existsSync(targetPath)) {
      throw new Error("找不到指定文件");
    }
    fs.unlinkSync(targetPath);
    return this.loadIndex();
  }

  listDocuments() {
    return this.documents;
  }

  getStats() {
    return {
      documentCount: this.documents.length,
      chunkCount: this.chunks.length,
      lastIndexedAt: this.lastIndexedAt
    };
  }
}

module.exports = {
  CampusRAG,
  tokenize,
  chunkText,
  sanitizeFileName
};
