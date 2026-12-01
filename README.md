# 修平科技大學校園 AI 問答系統（HUST Campus AI v2.0）

專為 **修平科技大學（HUST）** 設計的校園 AI 智慧問答系統，結合 **Node.js 後端安全代理**、**校內規章 RAG 文件檢索（支援 `.md` / `.txt` / `.pdf`）**、**Google AI（Gemini）多模態對話**，以及 **互動校園導覽地圖** 與 **學期行事曆倒數** 功能。

## 功能特色

- **後端安全代理隱藏 API Key**：將 `GEMINI_API_KEY` 保管於伺服器端 `.env`，絕不外洩至瀏覽器或公開 Git 倉庫。
- **校內規章 RAG 檢索與管理**：自動索引 `docs/` 內的 Markdown、純文字與 PDF 文件，回答時附上可展開的校內文件引用依據，並可透過網頁直接上傳新規章與即時重建索引。
- **多模態提問與檔案上傳**：支援文字、中文語音輸入，以及點選／拖曳／貼上圖片、PDF、純文字檔交由 AI 解析。
- **修平校園互動導覽地圖**：點選 SVG 校區建築（樹德樓、松月樓、圖書資訊處、工程實習大樓、霽月樓宿舍等）查看單位與分機，一鍵帶入 AI 提問。
- **學期行事曆與日程倒數**：依目前日期自動計算選課、學貸減免、期末考與假期倒數天數，支援分類篩選。
- **多身分視角與深淺主題**：支援「在校生／新生與家長／教職員」切換、處室分機即時搜尋、深色／淺色模式與手機響應式設計。

## 快速啟動（建議：後端安全代理 + RAG 模式）

```powershell
# 1. 安裝套件（PDF 解析用）
npm install

# 2. 建立環境設定檔並填入你的 Google AI API Key
Copy-Item .env.example .env

# 3. 啟動伺服器
npm start
```

開啟瀏覽器前往 `http://localhost:3000` 即可使用完整系統。

> 純靜態展示模式：亦可直接雙擊開啟 `index.html`（離線知識庫或於設定彈窗自填 Google AI API Key）。

## 執行自動化測試

```powershell
npm test
```

## 專案目錄結構

- `server/index.js`：Node.js HTTP 伺服器、靜態白名單服務與 Google AI 安全代理 API
- `server/rag.js`：校內 `.md` / `.txt` / `.pdf` 文件分塊與中英混合 BM25/TF-IDF 檢索模組
- `docs/`：修平科技大學校內規章與指引文件（RAG 知識庫來源）
- `index.html` / `styles.css` / `app.js` / `knowledge.js`：前端介面、互動校園地圖、行事曆與多模態對話系統
- `tests/`：RAG 檢索單元測試與後端 HTTP API 整合測試

## 後端 API 一覽

| 方法與路徑 | 說明 |
| --- | --- |
| `GET /api/health` | 檢查伺服器狀態、金鑰設定與 RAG 索引統計 |
| `POST /api/chat` | RAG 檢索 + Google AI（Gemini）安全代理問答 |
| `GET /api/kb/docs` | 取得已索引之校內知識庫文件清單 |
| `POST /api/kb/upload` | 上傳新 `.md` / `.txt` / `.pdf` 至 `docs/` 並立即重建索引 |
| `POST /api/kb/reindex` | 重新掃描 `docs/` 重建索引 |
| `DELETE /api/kb/docs/:name` | 移除指定知識庫文件並重建索引 |
