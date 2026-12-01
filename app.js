/**
 * 修平科技大學校園 AI 問答系統 - 核心互動邏輯
 */

(() => {
  const { ROLES, RECOMMENDED_PROMPTS, DIRECTORY, searchLocalKB } = window.HUST_DATA;

  const STORAGE_KEYS = {
    CHATS: "hust_ai_chats_v1",
    THEME: "hust_ai_theme_v1",
    ROLE: "hust_ai_role_v1",
    SETTINGS: "hust_ai_settings_v1"
  };

  // 全域狀態
  const state = {
    chats: [],
    activeChatId: null,
    role: "student",
    category: "all",
    pendingFiles: [],
    isGenerating: false,
    streamAbortToken: 0,
    settings: {
      mode: "local", // "local" | "api"
      apiEndpoint: "",
      streamEffect: true
    }
  };

  const MAX_FILES = 5;
  const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

  // DOM 參照
  const el = {
    sidebar: document.getElementById("sidebar"),
    sidebarBackdrop: document.getElementById("sidebarBackdrop"),
    openSidebarBtn: document.getElementById("openSidebarBtn"),
    closeSidebarBtn: document.getElementById("closeSidebarBtn"),
    newChatBtn: document.getElementById("newChatBtn"),
    roleSelector: document.getElementById("roleSelector"),
    historyList: document.getElementById("historyList"),
    clearHistoryBtn: document.getElementById("clearHistoryBtn"),

    currentChatTitle: document.getElementById("currentChatTitle"),
    engineStatusText: document.getElementById("engineStatusText"),
    themeToggleBtn: document.getElementById("themeToggleBtn"),

    chatScrollContainer: document.getElementById("chatScrollContainer"),
    welcomeView: document.getElementById("welcomeView"),
    welcomeSubtitle: document.getElementById("welcomeSubtitle"),
    categoryTabs: document.getElementById("categoryTabs"),
    promptGrid: document.getElementById("promptGrid"),
    messagesContainer: document.getElementById("messagesContainer"),

    quickChips: document.getElementById("quickChips"),
    chatForm: document.getElementById("chatForm"),
    attachmentPreview: document.getElementById("attachmentPreview"),
    fileInput: document.getElementById("fileInput"),
    attachBtn: document.getElementById("attachBtn"),
    userInput: document.getElementById("userInput"),
    sendBtn: document.getElementById("sendBtn"),
    voiceBtn: document.getElementById("voiceBtn"),

    openDirectoryBtn: document.getElementById("openDirectoryBtn"),
    directoryModal: document.getElementById("directoryModal"),
    directorySearch: document.getElementById("directorySearch"),
    directoryList: document.getElementById("directoryList"),

    openSettingsBtn: document.getElementById("openSettingsBtn"),
    settingsModal: document.getElementById("settingsModal"),
    engineModeSelect: document.getElementById("engineModeSelect"),
    apiEndpointGroup: document.getElementById("apiEndpointGroup"),
    apiEndpointInput: document.getElementById("apiEndpointInput"),
    streamEffectToggle: document.getElementById("streamEffectToggle"),
    saveSettingsBtn: document.getElementById("saveSettingsBtn"),

    toast: document.getElementById("toast")
  };

  // =========================================================================
  // 初始化
  // =========================================================================
  function init() {
    loadState();
    applyTheme(localStorage.getItem(STORAGE_KEYS.THEME) || "light");
    applyRoleUI();
    applySettingsUI();
    renderHistory();
    renderPromptCards();
    renderDirectory("");
    renderActiveChat();
    bindEvents();
  }

  function loadState() {
    try {
      const savedChats = JSON.parse(localStorage.getItem(STORAGE_KEYS.CHATS) || "[]");
      if (Array.isArray(savedChats)) {
        state.chats = savedChats;
      }
      const savedRole = localStorage.getItem(STORAGE_KEYS.ROLE);
      if (savedRole && ROLES[savedRole]) {
        state.role = savedRole;
      }
      const savedSettings = JSON.parse(localStorage.getItem(STORAGE_KEYS.SETTINGS) || "{}");
      state.settings = { ...state.settings, ...savedSettings };
    } catch {
      // 忽略損壞的本地紀錄
    }
  }

  function saveChats() {
    try {
      // 儲存前移除大型文字內容，避免超出瀏覽器 localStorage 容量上限
      const sanitized = state.chats.map((chat) => ({
        ...chat,
        messages: chat.messages.map((msg) =>
          msg.attachments
            ? {
                ...msg,
                attachments: msg.attachments.map(({ textContent, ...meta }) => ({
                  ...meta,
                  previewUrl:
                    meta.previewUrl && meta.previewUrl.length < 180000
                      ? meta.previewUrl
                      : null
                }))
              }
            : msg
        )
      }));
      localStorage.setItem(STORAGE_KEYS.CHATS, JSON.stringify(sanitized));
    } catch {
      // 若仍超過容量，退回僅保存檔名與大小
      try {
        const minimal = state.chats.map((chat) => ({
          ...chat,
          messages: chat.messages.map((msg) =>
            msg.attachments
              ? {
                  ...msg,
                  attachments: msg.attachments.map(({ textContent, previewUrl, ...meta }) => meta)
                }
              : msg
          )
        }));
        localStorage.setItem(STORAGE_KEYS.CHATS, JSON.stringify(minimal));
      } catch {
        // 忽略無法寫入的情況
      }
    }
  }

  // =========================================================================
  // 事件繫結
  // =========================================================================
  function bindEvents() {
    // 行動端側邊欄
    el.openSidebarBtn.addEventListener("click", () => toggleSidebar(true));
    el.closeSidebarBtn.addEventListener("click", () => toggleSidebar(false));
    el.sidebarBackdrop.addEventListener("click", () => toggleSidebar(false));

    // 新對話與清除紀錄
    el.newChatBtn.addEventListener("click", () => {
      state.streamAbortToken++;
      state.isGenerating = false;
      state.activeChatId = null;
      renderHistory();
      renderActiveChat();
      toggleSidebar(false);
      el.userInput.focus();
    });

    el.clearHistoryBtn.addEventListener("click", () => {
      if (state.chats.length === 0) return;
      if (!window.confirm("確定要清除全部對話紀錄嗎？")) return;
      state.chats = [];
      state.activeChatId = null;
      saveChats();
      renderHistory();
      renderActiveChat();
      showToast("已清除所有對話紀錄");
    });

    // 身分切換
    el.roleSelector.addEventListener("click", (e) => {
      const btn = e.target.closest(".role-pill");
      if (!btn) return;
      const role = btn.dataset.role;
      if (!ROLES[role]) return;
      state.role = role;
      localStorage.setItem(STORAGE_KEYS.ROLE, role);
      applyRoleUI();
      renderPromptCards();
      showToast(`已切換為「${ROLES[role].label}」視角`);
    });

    // 分類篩選
    el.categoryTabs.addEventListener("click", (e) => {
      const tab = e.target.closest(".cat-tab");
      if (!tab) return;
      state.category = tab.dataset.category;
      el.categoryTabs.querySelectorAll(".cat-tab").forEach((t) => {
        t.classList.toggle("active", t === tab);
      });
      renderPromptCards();
    });

    // 快速主題標籤
    el.quickChips.addEventListener("click", (e) => {
      const chip = e.target.closest(".chip");
      if (!chip) return;
      handleSendMessage(chip.dataset.prompt);
    });

    // 輸入框高度自適應與 Enter 送出
    el.userInput.addEventListener("input", () => {
      autoResizeTextarea();
      updateSendButtonState();
    });

    el.userInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (!el.sendBtn.disabled) {
          handleSendMessage(el.userInput.value);
        }
      }
    });

    el.chatForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!el.sendBtn.disabled) {
        handleSendMessage(el.userInput.value);
      }
    });

    // 主題切換
    el.themeToggleBtn.addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme");
      const next = current === "dark" ? "light" : "dark";
      applyTheme(next);
      localStorage.setItem(STORAGE_KEYS.THEME, next);
    });

    // 語音輸入
    setupVoiceInput();

    // 檔案上傳（點擊按鈕、拖曳至提問框、貼上圖片）
    setupFileUpload();

    // 彈窗：分機速查
    el.openDirectoryBtn.addEventListener("click", () => {
      toggleSidebar(false);
      openModal(el.directoryModal);
      el.directorySearch.focus();
    });
    el.directorySearch.addEventListener("input", (e) => {
      renderDirectory(e.target.value);
    });

    // 彈窗：AI 引擎設定
    el.openSettingsBtn.addEventListener("click", () => {
      toggleSidebar(false);
      el.engineModeSelect.value = state.settings.mode;
      el.apiEndpointInput.value = state.settings.apiEndpoint;
      el.streamEffectToggle.checked = state.settings.streamEffect;
      el.apiEndpointGroup.hidden = state.settings.mode !== "api";
      openModal(el.settingsModal);
    });

    el.engineModeSelect.addEventListener("change", () => {
      el.apiEndpointGroup.hidden = el.engineModeSelect.value !== "api";
    });

    el.saveSettingsBtn.addEventListener("click", () => {
      const mode = el.engineModeSelect.value;
      const endpoint = el.apiEndpointInput.value.trim();
      if (mode === "api" && !endpoint) {
        showToast("請輸入有效的後端 API Endpoint");
        el.apiEndpointInput.focus();
        return;
      }
      state.settings = {
        mode,
        apiEndpoint: endpoint,
        streamEffect: el.streamEffectToggle.checked
      };
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(state.settings));
      applySettingsUI();
      closeModal(el.settingsModal);
      showToast("系統設定已儲存");
    });

    // 彈窗通用關閉
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const modal = document.getElementById(btn.dataset.closeModal);
        if (modal) closeModal(modal);
      });
    });

    [el.directoryModal, el.settingsModal].forEach((modal) => {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) closeModal(modal);
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeModal(el.directoryModal);
        closeModal(el.settingsModal);
        toggleSidebar(false);
      }
    });
  }

  // =========================================================================
  // UI 渲染函式
  // =========================================================================
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
  }

  function applyRoleUI() {
    el.roleSelector.querySelectorAll(".role-pill").forEach((pill) => {
      const active = pill.dataset.role === state.role;
      pill.classList.toggle("active", active);
      pill.setAttribute("aria-selected", String(active));
    });
    el.welcomeSubtitle.textContent = ROLES[state.role].subtitle;
  }

  function applySettingsUI() {
    el.engineStatusText.textContent =
      state.settings.mode === "api" ? "自訂 API 串接模式" : "雛型知識庫模式";
  }

  function toggleSidebar(open) {
    el.sidebar.classList.toggle("open", open);
    el.sidebarBackdrop.classList.toggle("open", open);
  }

  function openModal(modal) {
    modal.hidden = false;
  }

  function closeModal(modal) {
    modal.hidden = true;
  }

  function renderPromptCards() {
    const filtered = RECOMMENDED_PROMPTS.filter((p) => {
      const catOk = state.category === "all" || p.category === state.category;
      const roleOk = p.roles.includes(state.role);
      return catOk && roleOk;
    });

    const list = filtered.length > 0 ? filtered : RECOMMENDED_PROMPTS.slice(0, 4);
    el.promptGrid.innerHTML = "";

    for (const item of list) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "prompt-card";
      card.innerHTML = `
        <div class="prompt-card-top">
          <span>${escapeHTML(item.tag)}</span>
          <span aria-hidden="true">→</span>
        </div>
        <div class="prompt-card-title">${escapeHTML(item.title)}</div>
        <div class="prompt-card-desc">${escapeHTML(item.desc)}</div>
      `;
      card.addEventListener("click", () => handleSendMessage(item.title));
      el.promptGrid.appendChild(card);
    }
  }

  function renderHistory() {
    el.historyList.innerHTML = "";
    if (state.chats.length === 0) {
      const empty = document.createElement("li");
      empty.className = "history-empty";
      empty.textContent = "尚無對話紀錄，試著提出第一個問題吧！";
      el.historyList.appendChild(empty);
      return;
    }

    for (const chat of state.chats) {
      const li = document.createElement("li");
      li.className = `history-item${chat.id === state.activeChatId ? " active" : ""}`;

      const titleSpan = document.createElement("span");
      titleSpan.className = "history-title";
      titleSpan.textContent = chat.title;

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "history-del-btn";
      delBtn.title = "刪除此對話";
      delBtn.setAttribute("aria-label", "刪除此對話");
      delBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>`;
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteChat(chat.id);
      });

      li.appendChild(titleSpan);
      li.appendChild(delBtn);
      li.addEventListener("click", () => {
        state.streamAbortToken++;
        state.isGenerating = false;
        state.activeChatId = chat.id;
        renderHistory();
        renderActiveChat();
        toggleSidebar(false);
      });

      el.historyList.appendChild(li);
    }
  }

  function deleteChat(chatId) {
    state.chats = state.chats.filter((c) => c.id !== chatId);
    if (state.activeChatId === chatId) {
      state.activeChatId = null;
    }
    saveChats();
    renderHistory();
    renderActiveChat();
    showToast("已刪除對話");
  }

  function renderActiveChat() {
    const chat = getActiveChat();
    if (!chat || chat.messages.length === 0) {
      el.welcomeView.hidden = false;
      el.messagesContainer.hidden = true;
      el.messagesContainer.innerHTML = "";
      el.currentChatTitle.textContent = "修平校園 AI 智慧問答";
      return;
    }

    el.welcomeView.hidden = true;
    el.messagesContainer.hidden = false;
    el.currentChatTitle.textContent = chat.title;
    el.messagesContainer.innerHTML = "";

    chat.messages.forEach((msg, index) => {
      const isLast = index === chat.messages.length - 1;
      el.messagesContainer.appendChild(createMessageElement(msg, isLast));
    });

    scrollToBottom();
  }

  function renderDirectory(keyword) {
    const q = keyword.trim().toLowerCase();
    const matched = DIRECTORY.filter(
      (d) =>
        !q ||
        d.unit.toLowerCase().includes(q) ||
        d.desc.toLowerCase().includes(q) ||
        d.ext.toLowerCase().includes(q)
    );

    el.directoryList.innerHTML = "";
    if (matched.length === 0) {
      el.directoryList.innerHTML = `<div class="history-empty">查無符合「${escapeHTML(keyword)}」的處室分機</div>`;
      return;
    }

    for (const item of matched) {
      const row = document.createElement("div");
      row.className = "dir-item";
      row.innerHTML = `
        <div>
          <div class="dir-name">${escapeHTML(item.unit)}</div>
          <div class="dir-desc">${escapeHTML(item.desc)}</div>
        </div>
        <div class="dir-ext">${escapeHTML(item.ext)}</div>
      `;
      el.directoryList.appendChild(row);
    }
  }

  // =========================================================================
  // 對話核心流程
  // =========================================================================
  function getActiveChat() {
    return state.chats.find((c) => c.id === state.activeChatId) || null;
  }

  async function handleSendMessage(rawText) {
    const text = (rawText || "").trim();
    const attachedFiles = [...state.pendingFiles];
    if ((!text && attachedFiles.length === 0) || state.isGenerating) return;

    // 清空輸入框與待上傳檔案列
    el.userInput.value = "";
    state.pendingFiles = [];
    renderAttachmentPreview();
    autoResizeTextarea();
    updateSendButtonState();

    // 若無現行對話，建立新對話
    let chat = getActiveChat();
    if (!chat) {
      const baseTitle = text || `📎 ${attachedFiles[0].name}`;
      chat = {
        id: "chat_" + Date.now(),
        title: baseTitle.length > 18 ? baseTitle.slice(0, 18) + "…" : baseTitle,
        createdAt: Date.now(),
        messages: []
      };
      state.chats.unshift(chat);
      state.activeChatId = chat.id;
    }

    // 加入使用者訊息
    const userMsg = {
      id: "msg_" + Date.now(),
      sender: "user",
      text,
      attachments: attachedFiles.map((f) => ({
        name: f.name,
        size: f.size,
        sizeLabel: f.sizeLabel,
        ext: f.ext,
        type: f.type,
        isImage: f.isImage,
        previewUrl: f.previewUrl || null
      })),
      time: formatTime(new Date())
    };
    chat.messages.push(userMsg);
    saveChats();
    renderHistory();

    // 切換為對話模式
    el.welcomeView.hidden = true;
    el.messagesContainer.hidden = false;
    el.currentChatTitle.textContent = chat.title;

    // 移除舊的延伸問題按鈕，避免畫面過長
    el.messagesContainer.querySelectorAll(".followup-list").forEach((n) => n.remove());
    el.messagesContainer.appendChild(createMessageElement(userMsg, false));
    scrollToBottom();

    // 顯示 AI 思考中佔位
    state.isGenerating = true;
    const myToken = ++state.streamAbortToken;
    const loadingRow = createLoadingElement();
    el.messagesContainer.appendChild(loadingRow);
    scrollToBottom();

    try {
      const reply = await fetchAIResponse(text, chat.messages, attachedFiles);
      if (myToken !== state.streamAbortToken) return;

      loadingRow.remove();

      const aiMsg = {
        id: "msg_" + (Date.now() + 1),
        sender: "ai",
        text: reply.answer,
        sources: reply.sources || [],
        followUps: reply.followUps || [],
        feedback: null,
        time: formatTime(new Date())
      };

      chat.messages.push(aiMsg);
      saveChats();

      if (state.settings.streamEffect) {
        await renderStreamingAIMessage(aiMsg, myToken);
      } else {
        el.messagesContainer.appendChild(createMessageElement(aiMsg, true));
        scrollToBottom();
      }
    } catch (err) {
      if (myToken !== state.streamAbortToken) return;
      loadingRow.remove();
      const errorMsg = {
        id: "msg_" + (Date.now() + 1),
        sender: "ai",
        text: `抱歉，連線至 AI 服務時發生錯誤：\`${err.message}\`\n\n請檢查 **「AI 引擎與設定」** 中的 API 位址，或切回「內建校園知識庫」繼續體驗。`,
        sources: ["系統錯誤回報"],
        followUps: [],
        feedback: null,
        time: formatTime(new Date())
      };
      chat.messages.push(errorMsg);
      saveChats();
      el.messagesContainer.appendChild(createMessageElement(errorMsg, true));
      scrollToBottom();
    } finally {
      if (myToken === state.streamAbortToken) {
        state.isGenerating = false;
        updateSendButtonState();
      }
    }
  }

  async function fetchAIResponse(question, history, attachments = []) {
    if (state.settings.mode === "api" && state.settings.apiEndpoint) {
      const res = await fetch(state.settings.apiEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: question,
          role: state.role,
          attachments: attachments.map((f) => ({
            name: f.name,
            type: f.type,
            size: f.size,
            textContent: f.textContent || null,
            dataUrl: f.previewUrl || null
          })),
          history: history.slice(-6).map((m) => ({ role: m.sender, content: m.text }))
        })
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      return {
        answer: data.answer || data.reply || "（API 未回傳有效文字內容）",
        sources: Array.isArray(data.sources) ? data.sources : ["校內 API"],
        followUps: Array.isArray(data.followUps) ? data.followUps : []
      };
    }

    // 內建知識庫模式：模擬短暫檢索延遲
    await sleep(420);
    return searchLocalKB(question, state.role, attachments);
  }

  async function renderStreamingAIMessage(aiMsg, token) {
    const tempMsg = { ...aiMsg, text: "", sources: [], followUps: [] };
    const row = createMessageElement(tempMsg, false);
    const bubble = row.querySelector(".bubble");
    el.messagesContainer.appendChild(row);

    const fullText = aiMsg.text;
    const stepSize = Math.max(3, Math.ceil(fullText.length / 45));

    for (let i = stepSize; i < fullText.length; i += stepSize) {
      if (token !== state.streamAbortToken) return;
      bubble.innerHTML = renderMarkdown(fullText.slice(0, i));
      scrollToBottom();
      await sleep(18);
    }

    if (token !== state.streamAbortToken) return;
    // 替換成完整帶有來源標註、操作列與追問建議的節點
    const finalRow = createMessageElement(aiMsg, true);
    row.replaceWith(finalRow);
    scrollToBottom();
  }

  function createLoadingElement() {
    const row = document.createElement("div");
    row.className = "message-row ai";
    row.innerHTML = `
      <div class="avatar ai" aria-hidden="true">AI</div>
      <div class="message-body">
        <div class="bubble">
          <div class="typing-indicator" aria-label="AI 正在檢索校園資料">
            <span></span><span></span><span></span>
          </div>
        </div>
      </div>
    `;
    return row;
  }

  function createMessageElement(msg, showFollowUps) {
    const row = document.createElement("div");
    row.className = `message-row ${msg.sender}`;

    const avatar = document.createElement("div");
    avatar.className = `avatar ${msg.sender}`;
    avatar.textContent = msg.sender === "ai" ? "AI" : "我";

    const body = document.createElement("div");
    body.className = "message-body";

    const bubble = document.createElement("div");
    bubble.className = "bubble";

    // 若使用者有附上檔案，顯示於氣泡上方
    if (msg.sender === "user" && Array.isArray(msg.attachments) && msg.attachments.length > 0) {
      const attWrap = document.createElement("div");
      attWrap.className = "msg-attachments";
      for (const att of msg.attachments) {
        if (att.isImage && att.previewUrl) {
          const img = document.createElement("img");
          img.className = "msg-att-img";
          img.src = att.previewUrl;
          img.alt = att.name;
          img.title = `${att.name} (${att.sizeLabel || ""})`;
          attWrap.appendChild(img);
        } else {
          const chip = document.createElement("div");
          chip.className = "msg-att-chip";
          chip.innerHTML = `
            <span aria-hidden="true">📎</span>
            <span class="msg-att-name">${escapeHTML(att.name)}</span>
            <span class="msg-att-meta">${escapeHTML(att.sizeLabel || "")}</span>
          `;
          attWrap.appendChild(chip);
        }
      }
      bubble.appendChild(attWrap);
    }

    if (msg.text) {
      const textNode = document.createElement("div");
      textNode.innerHTML =
        msg.sender === "ai"
          ? renderMarkdown(msg.text)
          : `<p>${escapeHTML(msg.text).replace(/\n/g, "<br/>")}</p>`;
      bubble.appendChild(textNode);
    }

    // 來源標註
    if (msg.sender === "ai" && msg.sources && msg.sources.length > 0) {
      const sourceWrap = document.createElement("div");
      sourceWrap.className = "source-tags";
      sourceWrap.innerHTML = `<span class="source-label">參考來源：</span>`;
      for (const src of msg.sources) {
        const tag = document.createElement("span");
        tag.className = "source-tag";
        tag.textContent = src;
        sourceWrap.appendChild(tag);
      }
      bubble.appendChild(sourceWrap);
    }

    body.appendChild(bubble);

    // 時間與回饋按鈕列
    const metaRow = document.createElement("div");
    metaRow.className = "message-meta-row";
    metaRow.innerHTML = `<span>${escapeHTML(msg.time || "")}</span>`;

    if (msg.sender === "ai" && msg.text) {
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "msg-action-btn";
      copyBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span>複製</span>`;
      copyBtn.addEventListener("click", () => {
        navigator.clipboard?.writeText(msg.text);
        showToast("已複製回覆內容");
      });

      const likeBtn = document.createElement("button");
      likeBtn.type = "button";
      likeBtn.className = `msg-action-btn${msg.feedback === "up" ? " active" : ""}`;
      likeBtn.innerHTML = `👍 <span>有幫助</span>`;
      likeBtn.addEventListener("click", () => {
        msg.feedback = msg.feedback === "up" ? null : "up";
        saveChats();
        likeBtn.classList.toggle("active", msg.feedback === "up");
        dislikeBtn.classList.remove("active");
        if (msg.feedback === "up") showToast("感謝回饋！這將協助優化校園知識庫");
      });

      const dislikeBtn = document.createElement("button");
      dislikeBtn.type = "button";
      dislikeBtn.className = `msg-action-btn${msg.feedback === "down" ? " active" : ""}`;
      dislikeBtn.innerHTML = `👎`;
      dislikeBtn.title = "回覆不夠準確";
      dislikeBtn.addEventListener("click", () => {
        msg.feedback = msg.feedback === "down" ? null : "down";
        saveChats();
        dislikeBtn.classList.toggle("active", msg.feedback === "down");
        likeBtn.classList.remove("active");
        if (msg.feedback === "down") showToast("已紀錄您的回饋，我們會持續補強資料");
      });

      metaRow.appendChild(copyBtn);
      metaRow.appendChild(likeBtn);
      metaRow.appendChild(dislikeBtn);
    }

    body.appendChild(metaRow);

    // 延伸追問建議
    if (showFollowUps && msg.sender === "ai" && msg.followUps && msg.followUps.length > 0) {
      const followWrap = document.createElement("div");
      followWrap.className = "followup-list";
      for (const q of msg.followUps) {
        const fBtn = document.createElement("button");
        fBtn.type = "button";
        fBtn.className = "followup-btn";
        fBtn.textContent = q;
        fBtn.addEventListener("click", () => handleSendMessage(q));
        followWrap.appendChild(fBtn);
      }
      body.appendChild(followWrap);
    }

    row.appendChild(avatar);
    row.appendChild(body);
    return row;
  }

  // =========================================================================
  // 語音輸入 (Web Speech API)
  // =========================================================================
  function setupVoiceInput() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      el.voiceBtn.addEventListener("click", () => {
        showToast("目前瀏覽器不支援語音輸入，請改用 Chrome 或 Edge");
      });
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = "zh-TW";
    recognition.interimResults = false;
    let isRecording = false;

    el.voiceBtn.addEventListener("click", () => {
      if (isRecording) {
        recognition.stop();
        return;
      }
      try {
        recognition.start();
      } catch {
        // 忽略重複啟動
      }
    });

    recognition.onstart = () => {
      isRecording = true;
      el.voiceBtn.classList.add("recording");
      showToast("請開始說話（繁體中文）…");
    };

    recognition.onend = () => {
      isRecording = false;
      el.voiceBtn.classList.remove("recording");
    };

    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript || "";
      if (transcript) {
        el.userInput.value = (el.userInput.value ? el.userInput.value + " " : "") + transcript;
        autoResizeTextarea();
        updateSendButtonState();
        el.userInput.focus();
      }
    };

    recognition.onerror = () => {
      isRecording = false;
      el.voiceBtn.classList.remove("recording");
      showToast("語音辨識未能完成，請確認麥克風權限");
    };
  }

  // =========================================================================
  // 輕量安全 Markdown 轉 HTML (支援粗體、清單、引言盒、簡易表格)
  // =========================================================================
  function escapeHTML(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatInline(text) {
    return escapeHTML(text)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`(.+?)`/g, "<code>$1</code>");
  }

  function renderMarkdown(md) {
    const lines = String(md).split("\n");
    const html = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i].trim();

      if (!line) {
        i++;
        continue;
      }

      // Markdown 表格
      if (line.startsWith("|") && i + 1 < lines.length && /^\|[\s\-:|]+\|$/.test(lines[i + 1].trim())) {
        const headers = line.slice(1, -1).split("|").map((c) => c.trim());
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().startsWith("|")) {
          rows.push(lines[i].trim().slice(1, -1).split("|").map((c) => c.trim()));
          i++;
        }
        const ths = headers.map((h) => `<th>${formatInline(h)}</th>`).join("");
        const trs = rows
          .map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join("")}</tr>`)
          .join("");
        html.push(`<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`);
        continue;
      }

      // 資訊提示框 >
      if (line.startsWith("> ")) {
        const quoteLines = [];
        while (i < lines.length && lines[i].trim().startsWith("> ")) {
          quoteLines.push(formatInline(lines[i].trim().slice(2)));
          i++;
        }
        html.push(`<div class="info-box">${quoteLines.join("<br/>")}</div>`);
        continue;
      }

      // 無序清單 -
      if (/^[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(`<li>${formatInline(lines[i].replace(/^\s*[-*]\s+/, ""))}</li>`);
          i++;
        }
        html.push(`<ul>${items.join("")}</ul>`);
        continue;
      }

      // 有序清單 1.
      if (/^\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(`<li>${formatInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
          i++;
        }
        html.push(`<ol>${items.join("")}</ol>`);
        continue;
      }

      // 一般段落
      html.push(`<p>${formatInline(line)}</p>`);
      i++;
    }

    return html.join("");
  }

  // =========================================================================
  // 檔案上傳管理（點選、拖曳、貼上圖片與預覽）
  // =========================================================================
  function setupFileUpload() {
    el.attachBtn.addEventListener("click", () => {
      el.fileInput.click();
    });

    el.fileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files.length > 0) {
        addFiles(e.target.files);
      }
      // 清空 input 值，確保同一個檔案移除後可再次選取
      el.fileInput.value = "";
    });

    // 拖曳檔案到提問框
    ["dragenter", "dragover"].forEach((evt) => {
      el.chatForm.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.chatForm.classList.add("drag-over");
      });
    });

    ["dragleave", "drop"].forEach((evt) => {
      el.chatForm.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.chatForm.classList.remove("drag-over");
      });
    });

    el.chatForm.addEventListener("drop", (e) => {
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) {
        addFiles(files);
      }
    });

    // 支援直接貼上截圖或檔案
    el.userInput.addEventListener("paste", (e) => {
      const files = e.clipboardData?.files;
      if (files && files.length > 0) {
        e.preventDefault();
        addFiles(files);
      }
    });
  }

  async function addFiles(fileList) {
    const incoming = Array.from(fileList);
    for (const file of incoming) {
      if (state.pendingFiles.length >= MAX_FILES) {
        showToast(`單次提問最多上傳 ${MAX_FILES} 個檔案`);
        break;
      }
      if (file.size > MAX_FILE_SIZE) {
        showToast(`「${file.name}」超過 10MB 限制，已略過`);
        continue;
      }

      const ext = (file.name.split(".").pop() || "FILE").toUpperCase().slice(0, 4);
      const isImage = file.type.startsWith("image/");
      const isText =
        file.type.startsWith("text/") ||
        /\.(txt|md|csv|json)$/i.test(file.name);

      const entry = {
        id: "f_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
        name: file.name,
        size: file.size,
        sizeLabel: formatFileSize(file.size),
        type: file.type || "application/octet-stream",
        ext,
        isImage,
        previewUrl: null,
        textContent: null
      };

      if (isImage) {
        entry.previewUrl = await readFileAsDataURL(file).catch(() => null);
      } else if (isText) {
        entry.textContent = await readFileAsText(file).catch(() => null);
      }

      state.pendingFiles.push(entry);
    }

    renderAttachmentPreview();
    updateSendButtonState();
  }

  function renderAttachmentPreview() {
    el.attachmentPreview.innerHTML = "";
    if (state.pendingFiles.length === 0) {
      el.attachmentPreview.hidden = true;
      return;
    }

    el.attachmentPreview.hidden = false;
    for (const file of state.pendingFiles) {
      const card = document.createElement("div");
      card.className = "attachment-card";

      const thumbHTML =
        file.isImage && file.previewUrl
          ? `<img class="att-thumb" src="${file.previewUrl}" alt="${escapeHTML(file.name)}" />`
          : `<div class="att-badge">${escapeHTML(file.ext)}</div>`;

      card.innerHTML = `
        ${thumbHTML}
        <div class="att-info">
          <span class="att-name" title="${escapeHTML(file.name)}">${escapeHTML(file.name)}</span>
          <span class="att-size">${escapeHTML(file.sizeLabel)}</span>
        </div>
        <button type="button" class="att-remove" aria-label="移除 ${escapeHTML(file.name)}" title="移除檔案">×</button>
      `;

      card.querySelector(".att-remove").addEventListener("click", () => {
        state.pendingFiles = state.pendingFiles.filter((f) => f.id !== file.id);
        renderAttachmentPreview();
        updateSendButtonState();
      });

      el.attachmentPreview.appendChild(card);
    }
  }

  function readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function readFileAsText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || "").slice(0, 8000));
      reader.onerror = reject;
      reader.readAsText(file, "UTF-8");
    });
  }

  function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  // =========================================================================
  // 工具函式
  // =========================================================================
  function autoResizeTextarea() {
    el.userInput.style.height = "auto";
    el.userInput.style.height = Math.min(el.userInput.scrollHeight, 140) + "px";
  }

  function updateSendButtonState() {
    const hasContent =
      el.userInput.value.trim().length > 0 || state.pendingFiles.length > 0;
    el.sendBtn.disabled = state.isGenerating || !hasContent;
  }

  function scrollToBottom() {
    el.chatScrollContainer.scrollTop = el.chatScrollContainer.scrollHeight;
  }

  function formatTime(date) {
    return date.toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  let toastTimer = null;
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.remove("show");
    }, 2400);
  }

  // 啟動應用
  init();
})();
