# 修平科技大學校園 AI 問答系統（HUST AI Prototype）

以純 HTML / CSS / JavaScript 建置的修平科技大學校園 AI 智慧問答系統前端雛型，無需安裝套件即可直接於瀏覽器開啟展示，並預留未來串接真實 LLM / RAG 後端 API 的介面。

## 檔案說明

- `index.html`：主介面架構（側邊欄導覽、身分切換、歡迎頁、對話區、處室分機速查與 AI 引擎設定彈窗）
- `styles.css`：修平深藍金視覺風格、深色／淺色主題切換與響應式設計
- `knowledge.js`：內建修平科技大學示範知識庫（交通公車、學院系所、註冊組與生輔組分機、宿舍、學貸、圖資系統）與檢索邏輯
- `app.js`：多對話歷史管理、打字機流式回覆、中文語音輸入、檔案上傳（點選／拖曳／貼上截圖）與自訂 API 串接

## 使用方式

1. 複製 `config.local.example.js` 為 `config.local.js`，填入你的 Google AI API Key（或直接開啟網頁後於左側 **「AI 引擎與設定」** 貼上金鑰）。
2. 直接以瀏覽器開啟 `index.html` 即可體驗 **Google AI（Gemini）多輪對話與圖片／PDF／純文字檔解析**。

> 注意：`config.local.js` 已加入 `.gitignore`，不會被提交到公開 Git 倉庫。

## 後端 API 串接格式（預留）

點擊左側 **「AI 引擎與設定」** 可切換為「自訂後端 API 模式」，系統將以 `POST JSON` 傳送：

```json
{
  "message": "使用者提問內容",
  "role": "student",
  "attachments": [
    { "name": "檔名", "type": "MIME", "size": 1234, "textContent": null, "dataUrl": null }
  ],
  "history": [
    { "role": "user", "content": "..." }
  ]
}
```

預期回傳 JSON 格式：

```json
{
  "answer": "AI 回覆內容（支援 Markdown）",
  "sources": ["教務處註冊組"],
  "followUps": ["延伸追問 1", "延伸追問 2"]
}
```
