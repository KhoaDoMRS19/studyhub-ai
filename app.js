// =========================================================================
// 1. CẤU HÌNH BẮT BUỘC (BẠN CHỈ CẦN SỬA ĐÚNG PHẦN NÀY)
// =========================================================================
const ADMIN_EMAIL = "dankkhoa40@gmail.com".toLowerCase();       // <-- Thay Gmail của bạn (quyền Admin)
const PARTNER_EMAIL = "phandung.tanbien@gmail.com".toLowerCase();   // <-- Thay Gmail người yêu của bạn
const ALLOWED_EMAILS = [ADMIN_EMAIL, PARTNER_EMAIL];

// Dán firebaseConfig lấy từ Firebase Console -> Project Settings vào đây:
const firebaseConfig = {
  apiKey: "AIzaSyDi1R7zvmm8vIauuagp2mIaHFFDhb3g1VE",
  authDomain: "studyhub-ai-20382.firebaseapp.com",
  projectId: "studyhub-ai-20382",
  storageBucket: "studyhub-ai-20382.firebasestorage.app",
  messagingSenderId: "55693699625",
  appId: "1:55693699625:web:e2f8a3e59284bff3694a38"
};

// =========================================================================
// 2. KHỞI TẠO FIREBASE & PDF.JS
// =========================================================================
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
}

// =========================================================================
// 3. TRẠNG THÁI ỨNG DỤNG (STATE)
// =========================================================================
function getDefaultProviders() {
  return [
    {
      id: "gemini",
      name: "1. Google Gemini (Ưu tiên chính)",
      type: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "",
      model: "gemini-2.5-flash",
      enabled: true
    },
    {
      id: "groq",
      name: "2. Groq (Dự phòng siêu tốc)",
      type: "openai",
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "",
      model: "llama-3.3-70b-versatile",
      enabled: true
    },
    {
      id: "openrouter",
      name: "3. OpenRouter (Dự phòng đa model miễn phí)",
      type: "openai",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "",
      model: "qwen/qwen-2.5-72b-instruct:free",
      enabled: true
    }
  ];
}

const state = {
  user: null,
  userEmail: "",
  isAdmin: false,
  subjects: [],
  currentSubjectId: null,
  documents: [],
  docPagesCache: {}, // docId -> [{ page, text }]
  currentDocId: null,
  messages: [],
  plans: [],
  myProviders: getDefaultProviders(),
  editingProviders: getDefaultProviders(),
  adminTargetEmail: "",
  mainView: "study", // 'home' | 'study'
  mobileTab: "chat", // 'home' | 'files' | 'reader' | 'chat'
  colVisible: { left: true, middle: true, right: true },
  isSending: false
};

// =========================================================================
// 4. TIỆN ÍCH CHUNG (TOAST, ESCAPE, MARKDOWN + KATEX)
// =========================================================================
function showToast(msg, type = "info") {
  const container = document.getElementById("toast-container");
  const colors = {
    info: "bg-slate-800 text-white border-slate-700",
    success: "bg-emerald-600 text-white border-emerald-500",
    warn: "bg-amber-500 text-white border-amber-400",
    error: "bg-red-600 text-white border-red-500"
  };
  const el = document.createElement("div");
  el.className = `pointer-events-auto px-4 py-2.5 rounded-xl text-xs font-medium shadow-lg border ${colors[type] || colors.info} transition-opacity`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 300);
  }, 3600);
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderMarkdownWithMathAndCitations(rawText = "") {
  // Ẩn khối studyplan JSON khỏi bong bóng chat
  let text = rawText.replace(/```studyplan[\s\S]*?```/g, "").trim();

  // Bảo vệ công thức KaTeX khỏi bị Marked phá ký tự _ và *
  const mathTokens = [];
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (m) => {
    mathTokens.push(m);
    return `@@MATH_TOKEN_${mathTokens.length - 1}@@`;
  });
  text = text.replace(/\$([^\n$]+?)\$/g, (m) => {
    mathTokens.push(m);
    return `@@MATH_TOKEN_${mathTokens.length - 1}@@`;
  });

  // Render Markdown
  let html = marked.parse(text, { breaks: true, gfm: true });
  // Lọc thẻ script cơ bản
  html = html.replace(/<script[\s\S]*?<\/script>/gi, "");

  // Khôi phục công thức toán
  html = html.replace(/@@MATH_TOKEN_(\d+)@@/g, (_, idx) => escapeHtml(mathTokens[Number(idx)] || ""));

  // Biến trích dẫn [Tên file - tr. X] thành nút bấm nhảy trang
  html = html.replace(/\[([^\[\]]+?)\s*[-–,]\s*(?:tr\.?|trang|p\.?)\s*(\d+)\]/gi, (_, fileName, pageNum) => {
    const cleanFile = fileName.trim();
    return `<button type="button" class="citation-btn inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-md bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 border border-brand-200 dark:border-brand-800 text-[11px] font-medium hover:bg-brand-100 transition align-baseline" data-file="${escapeHtml(cleanFile)}" data-page="${pageNum}">📄 ${escapeHtml(cleanFile)} - tr. ${pageNum}</button>`;
  });

  return html;
}

function applyKatex(container) {
  if (!window.renderMathInElement || !container) return;
  try {
    renderMathInElement(container, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "$", right: "$", display: false }
      ],
      throwOnError: false
    });
  } catch (e) {
    console.warn("KaTeX warning:", e);
  }
}

// =========================================================================
// 5. ĐƯỜNG DẪN FIRESTORE (TÁCH BIỆT TUYỆT ĐỐI THEO EMAIL)
// =========================================================================
function userRootRef() {
  return db.collection("users").doc(state.userEmail);
}
function subjectsCol() {
  return userRootRef().collection("subjects");
}
function docsCol(subjectId) {
  return subjectsCol().doc(subjectId).collection("documents");
}
function messagesCol(subjectId) {
  return subjectsCol().doc(subjectId).collection("messages");
}
function plansCol() {
  return userRootRef().collection("plans");
}
function memberConfigRef(email) {
  return db.collection("memberConfigs").doc(email.toLowerCase());
}

// =========================================================================
// 6. ĐĂNG NHẬP & KIỂM TRA 2 GMAIL
// =========================================================================
document.getElementById("btn-google-login").addEventListener("click", async () => {
  const errBox = document.getElementById("auth-error");
  errBox.classList.add("hidden");
  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await auth.signInWithPopup(provider);
  } catch (err) {
    errBox.textContent = "Không đăng nhập được: " + err.message;
    errBox.classList.remove("hidden");
  }
});

document.getElementById("btn-logout").addEventListener("click", () => auth.signOut());

auth.onAuthStateChanged(async (user) => {
  const authScreen = document.getElementById("auth-screen");
  const appShell = document.getElementById("app-shell");
  const errBox = document.getElementById("auth-error");

  if (!user) {
    state.user = null;
    authScreen.classList.remove("hidden");
    appShell.classList.add("hidden");
    lucide.createIcons();
    return;
  }

  const email = (user.email || "").toLowerCase();
  if (!ALLOWED_EMAILS.includes(email)) {
    await auth.signOut();
    errBox.textContent = `Tài khoản (${email}) không nằm trong danh sách 2 Gmail được phép truy cập StudyHub AI.`;
    errBox.classList.remove("hidden");
    return;
  }

  state.user = user;
  state.userEmail = email;
  state.isAdmin = email === ADMIN_EMAIL;
  state.adminTargetEmail = email;

  document.getElementById("user-badge").textContent = state.isAdmin ? `Admin · ${email}` : email;
  authScreen.classList.add("hidden");
  appShell.classList.remove("hidden");

  await bootstrapUserData();
  lucide.createIcons();
});

async function bootstrapUserData() {
  await loadMyProviders();
  await loadPlans();
  await loadSubjects();

  if (state.subjects.length === 0) {
    await seedSampleSubject();
    await loadSubjects();
  }

  if (state.subjects.length > 0) {
    await selectSubject(state.subjects[0].id);
  }
  renderProviderDropdown();
  renderHomeView();
  applyResponsiveLayout();
}

// =========================================================================
// 7. MÔN HỌC MẪU LẦN ĐẦU
// =========================================================================
async function seedSampleSubject() {
  const mode = state.isAdmin ? "engineering" : "chinese";
  const subjRef = await subjectsCol().add({
    name: state.isAdmin ? "Môn mẫu — Nhập môn Kỹ thuật" : "Môn mẫu — Tiếng Trung giao tiếp",
    mode,
    createdAt: Date.now(),
    updatedAt: Date.now()
  });

  const samplePages = state.isAdmin
    ? [
        { page: 1, text: "# Chương 1: Định luật Ohm & Mạch điện cơ bản\n\nĐịnh luật Ohm phát biểu mối liên hệ giữa điện áp $U$, dòng điện $I$ và điện trở $R$:\n$$U = I \\cdot R$$\nCông suất tiêu thụ trên điện trở được tính bằng $P = U \\cdot I = I^2 R$." },
        { page: 2, text: "# Chương 2: Quy tắc trích dẫn & Lộ trình ôn thi\n\n- Bạn có thể thử hỏi AI: *\"Giải thích công suất trên điện trở và cho ví dụ\"*.\n- Hoặc thử nhắn: *\"3 ngày nữa mình có bài kiểm tra chương 1 và 2\"* để AI tự động tạo lộ trình sang mục **Hôm nay**." }
      ]
    : [
        { page: 1, text: "# Bài 1: Chào hỏi cơ bản (问候)\n\n- 你好 (nǐ hǎo): Xin chào\n- 谢谢 (xièxie): Cảm ơn\n- 不客气 (bú kèqi): Đừng khách sáo\n\n**Ngữ pháp:** Khi hai thanh 3 đi liền nhau như 你好 (nǐ hǎo), thanh 3 đầu tiên đọc biến âm thành thanh 2 (ní hǎo)." },
        { page: 2, text: "# Bài 2: Mẹo học với StudyHub AI\n\n- Thử hỏi AI: *\"Giải thích quy tắc biến âm của 你好 và đặt 3 câu ví dụ\"*.\n- Hoặc nhắn: *\"3 ngày nữa mình kiểm tra bài 1 và bài 2\"* để hệ thống tự lên tiến độ học từng ngày." }
      ];

  await saveDocumentWithPages(subjRef.id, "Huong-dan-nhanh.md", "md", samplePages);
}

// =========================================================================
// 8. QUẢN LÝ MÔN HỌC
// =========================================================================
async function loadSubjects() {
  const snap = await subjectsCol().orderBy("updatedAt", "desc").get();
  state.subjects = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderSubjectSelect();
  renderHomeView();
}

function renderSubjectSelect() {
  const select = document.getElementById("subject-select");
  select.innerHTML = state.subjects
    .map((s) => `<option value="${s.id}" ${s.id === state.currentSubjectId ? "selected" : ""}>${escapeHtml(s.name)}</option>`)
    .join("");
  updateSubjectModeBadge();
}

function getCurrentSubject() {
  return state.subjects.find((s) => s.id === state.currentSubjectId) || null;
}

function updateSubjectModeBadge() {
  const subj = getCurrentSubject();
  const el = document.getElementById("subject-mode-badge");
  if (!subj) { el.textContent = ""; return; }
  const labels = {
    engineering: "Chế độ: Kỹ thuật (Toán KaTeX · Code · Phân tích bước)",
    chinese: "Chế độ: Ngôn ngữ Trung (Chữ Hán · Pinyin · Ngữ pháp)",
    general: "Chế độ: Tổng hợp"
  };
  el.textContent = labels[subj.mode] || labels.general;
}

async function selectSubject(subjectId) {
  state.currentSubjectId = subjectId;
  state.currentDocId = null;
  renderSubjectSelect();
  await Promise.all([loadDocuments(subjectId), loadMessages(subjectId)]);
  if (state.documents.length > 0) {
    await openDocument(state.documents[0].id);
  } else {
    renderEmptyReader();
  }
}

document.getElementById("subject-select").addEventListener("change", (e) => selectSubject(e.target.value));

// Modal tạo môn học
function openSubjectModal() {
  document.getElementById("input-subject-name").value = "";
  document.getElementById("input-subject-mode").value = state.isAdmin ? "engineering" : "chinese";
  document.getElementById("modal-subject").classList.remove("hidden");
  document.getElementById("input-subject-name").focus();
}
document.getElementById("btn-add-subject").addEventListener("click", openSubjectModal);
document.getElementById("btn-quick-new-subject").addEventListener("click", openSubjectModal);
document.getElementById("btn-cancel-subject").addEventListener("click", () => {
  document.getElementById("modal-subject").classList.add("hidden");
});

document.getElementById("btn-confirm-subject").addEventListener("click", async () => {
  const name = document.getElementById("input-subject-name").value.trim();
  const mode = document.getElementById("input-subject-mode").value;
  if (!name) return showToast("Vui lòng nhập tên môn học", "warn");
  const ref = await subjectsCol().add({ name, mode, createdAt: Date.now(), updatedAt: Date.now() });
  document.getElementById("modal-subject").classList.add("hidden");
  await loadSubjects();
  await selectSubject(ref.id);
  switchMainView("study");
  showToast(`Đã tạo môn "${name}"`, "success");
});

document.getElementById("btn-delete-subject").addEventListener("click", async () => {
  const subj = getCurrentSubject();
  if (!subj) return;
  if (!confirm(`Xóa môn "${subj.name}" cùng toàn bộ tài liệu và lịch sử chat của môn này?`)) return;

  // Xóa tài liệu & chunks
  const docsSnap = await docsCol(subj.id).get();
  for (const d of docsSnap.docs) {
    await deleteDocument(subj.id, d.id, true);
  }
  // Xóa tin nhắn
  const msgSnap = await messagesCol(subj.id).get();
  for (const m of msgSnap.docs) await m.ref.delete();

  await subjectsCol().doc(subj.id).delete();
  showToast(`Đã xóa môn "${subj.name}"`, "info");
  await loadSubjects();
  if (state.subjects.length > 0) await selectSubject(state.subjects[0].id);
  else {
    state.currentSubjectId = null;
    state.documents = [];
    state.messages = [];
    renderDocumentsList();
    renderMessages();
    renderEmptyReader();
  }
});

// =========================================================================
// 9. CHUYỂN ĐỔI TÀI LIỆU (PDF / DOCX / TXT / MD) SANG MARKDOWN THEO TRANG
// =========================================================================
async function parseFileToPages(file, onProgress) {
  const ext = file.name.split(".").pop().toLowerCase();

  if (ext === "pdf") {
    const buffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
    const pages = [];
    let totalChars = 0;

    for (let p = 1; p <= pdf.numPages; p++) {
      if (onProgress) onProgress(`Đang đọc PDF trang ${p}/${pdf.numPages}...`);
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      let lastY = null;
      let lines = [];
      let currentLine = "";

      for (const item of content.items) {
        const y = item.transform ? Math.round(item.transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 6) {
          lines.push(currentLine.trim());
          currentLine = item.str;
        } else {
          currentLine += (currentLine && !currentLine.endsWith(" ") && !item.str.startsWith(" ") ? " " : "") + item.str;
        }
        lastY = y;
      }
      if (currentLine.trim()) lines.push(currentLine.trim());
      const text = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
      totalChars += text.length;
      pages.push({ page: p, text: text || "(Trang này không có văn bản — có thể là hình vẽ hoặc trang trống)" });
    }

    if (pdf.numPages > 0 && totalChars / pdf.numPages < 25) {
      showToast("Cảnh báo: File PDF này có rất ít chữ (có thể là ảnh scan).", "warn");
    }
    return pages;
  }

  if (ext === "docx") {
    if (onProgress) onProgress("Đang chuyển Word (.docx) sang Markdown...");
    const buffer = await file.arrayBuffer();
    const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
    const md = htmlToCleanMarkdown(result.value);
    return splitTextIntoLogicalPages(md, 2600);
  }

  // TXT hoặc MD
  const rawText = await file.text();
  return splitTextIntoLogicalPages(rawText.trim(), 2600);
}

function htmlToCleanMarkdown(html) {
  const div = document.createElement("div");
  div.innerHTML = html;
  function walk(node) {
    if (node.nodeType === 3) return node.textContent;
    if (node.nodeType !== 1) return "";
    const tag = node.tagName.toLowerCase();
    const inner = Array.from(node.childNodes).map(walk).join("");
    if (tag === "h1") return `\n# ${inner.trim()}\n\n`;
    if (tag === "h2") return `\n## ${inner.trim()}\n\n`;
    if (tag === "h3") return `\n### ${inner.trim()}\n\n`;
    if (tag === "p") return `${inner.trim()}\n\n`;
    if (tag === "li") return `- ${inner.trim()}\n`;
    if (tag === "ul" || tag === "ol") return `\n${inner}\n`;
    if (tag === "strong" || tag === "b") return `**${inner}**`;
    if (tag === "em" || tag === "i") return `*${inner}*`;
    if (tag === "br") return "\n";
    if (tag === "tr") return `| ${inner}\n`;
    if (tag === "td" || tag === "th") return `${inner.trim()} | `;
    return inner;
  }
  return walk(div).replace(/\n{3,}/g, "\n\n").trim();
}

function splitTextIntoLogicalPages(text, charsPerPage = 2600) {
  if (!text) return [{ page: 1, text: "(Tài liệu trống)" }];
  const paragraphs = text.split(/\n\n+/);
  const pages = [];
  let buf = "";
  for (const para of paragraphs) {
    if (buf.length + para.length > charsPerPage && buf.length > 0) {
      pages.push({ page: pages.length + 1, text: buf.trim() });
      buf = para;
    } else {
      buf += (buf ? "\n\n" : "") + para;
    }
  }
  if (buf.trim()) pages.push({ page: pages.length + 1, text: buf.trim() });
  return pages;
}

// Lưu tài liệu chia gói 15 trang / chunk để an toàn cho sách 150-500 trang trên Firebase miễn phí
async function saveDocumentWithPages(subjectId, name, fileType, pages, isNote = false) {
  const CHUNK_SIZE = 15;
  const chunkCount = Math.ceil(pages.length / CHUNK_SIZE);
  const docRef = await docsCol(subjectId).add({
    name,
    fileType,
    isNote,
    pageCount: pages.length,
    chunkCount,
    pinned: true,
    createdAt: Date.now()
  });

  for (let i = 0; i < chunkCount; i++) {
    const slice = pages.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    await docRef.collection("chunks").doc(`chunk_${i}`).set({ index: i, pages: slice });
  }
  await subjectsCol().doc(subjectId).update({ updatedAt: Date.now() });
  state.docPagesCache[docRef.id] = pages;
  return docRef.id;
}

async function loadDocumentPages(subjectId, docId) {
  if (state.docPagesCache[docId]) return state.docPagesCache[docId];
  const snap = await docsCol(subjectId).doc(docId).collection("chunks").orderBy("index", "asc").get();
  const pages = [];
  snap.docs.forEach((d) => {
    const arr = d.data().pages || [];
    pages.push(...arr);
  });
  state.docPagesCache[docId] = pages;
  return pages;
}

async function loadDocuments(subjectId) {
  const snap = await docsCol(subjectId).orderBy("createdAt", "desc").get();
  state.documents = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderDocumentsList();
}

function renderDocumentsList() {
  const list = document.getElementById("documents-list");
  const pinnedCount = state.documents.filter((d) => d.pinned).length;
  document.getElementById("pinned-count-label").textContent = `${pinnedCount}/${state.documents.length} đã chọn`;

  if (state.documents.length === 0) {
    list.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Chưa có tài liệu nào. Bấm "Tải PDF / DOCX / MD" ở trên.</p>`;
    return;
  }

  list.innerHTML = state.documents
    .map((doc) => {
      const active = doc.id === state.currentDocId;
      return `
        <div class="group flex items-center gap-2 p-2 rounded-xl border transition cursor-pointer ${
          active
            ? "bg-brand-50 dark:bg-brand-950/50 border-brand-300 dark:border-brand-800"
            : "bg-slate-50/70 dark:bg-slate-800/40 border-transparent hover:border-slate-200 dark:hover:border-slate-700"
        }" data-open-doc="${doc.id}">
          <input type="checkbox" class="doc-pin-checkbox w-4 h-4 rounded accent-brand-600 shrink-0" data-pin-doc="${doc.id}" ${doc.pinned ? "checked" : ""} />
          <div class="min-w-0 flex-1">
            <div class="text-xs font-medium truncate">${escapeHtml(doc.name)}</div>
            <div class="text-[10px] text-slate-500">${doc.isNote ? "Ghi chú" : (doc.fileType || "file").toUpperCase()} · ${doc.pageCount || 1} trang</div>
          </div>
          <button class="doc-del-btn opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-red-100 dark:hover:bg-red-950 text-slate-400 hover:text-red-500 transition" data-del-doc="${doc.id}" title="Xóa tài liệu">
            <i data-lucide="x" class="w-3.5 h-3.5"></i>
          </button>
        </div>
      `;
    })
    .join("");
  lucide.createIcons();
}

// Sự kiện danh sách tài liệu
document.getElementById("documents-list").addEventListener("click", async (e) => {
  const pinBox = e.target.closest(".doc-pin-checkbox");
  if (pinBox) {
    e.stopPropagation();
    const docId = pinBox.dataset.pinDoc;
    const pinned = pinBox.checked;
    const docObj = state.documents.find((d) => d.id === docId);
    if (docObj) docObj.pinned = pinned;
    await docsCol(state.currentSubjectId).doc(docId).update({ pinned });
    renderDocumentsList();
    return;
  }

  const delBtn = e.target.closest(".doc-del-btn");
  if (delBtn) {
    e.stopPropagation();
    const docId = delBtn.dataset.delDoc;
    const docObj = state.documents.find((d) => d.id === docId);
    if (!confirm(`Xóa tài liệu "${docObj?.name}"?`)) return;
    await deleteDocument(state.currentSubjectId, docId);
    return;
  }

  const row = e.target.closest("[data-open-doc]");
  if (row) {
    await openDocument(row.dataset.openDoc);
    if (window.innerWidth < 1024) switchMobileTab("reader");
  }
});

async function deleteDocument(subjectId, docId, silent = false) {
  const chunks = await docsCol(subjectId).doc(docId).collection("chunks").get();
  for (const c of chunks.docs) await c.ref.delete();
  await docsCol(subjectId).doc(docId).delete();
  delete state.docPagesCache[docId];
  if (!silent) {
    await loadDocuments(subjectId);
    if (state.currentDocId === docId) {
      state.currentDocId = null;
      if (state.documents.length > 0) await openDocument(state.documents[0].id);
      else renderEmptyReader();
    }
    showToast("Đã xóa tài liệu", "info");
  }
}

// Upload nhiều file
document.getElementById("file-upload-input").addEventListener("change", async (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  if (!files.length || !state.currentSubjectId) return;

  const progressEl = document.getElementById("upload-progress");
  progressEl.classList.remove("hidden");

  try {
    let lastDocId = null;
    for (const file of files) {
      progressEl.textContent = `Đang xử lý "${file.name}"...`;
      const pages = await parseFileToPages(file, (msg) => (progressEl.textContent = `${file.name}: ${msg}`));
      progressEl.textContent = `Đang lưu "${file.name}" (${pages.length} trang) lên Firebase...`;
      const ext = file.name.split(".").pop().toLowerCase();
      lastDocId = await saveDocumentWithPages(state.currentSubjectId, file.name, ext, pages, false);
    }
    await loadDocuments(state.currentSubjectId);
    if (lastDocId) await openDocument(lastDocId);
    showToast(`Đã tải lên ${files.length} tài liệu thành công!`, "success");
  } catch (err) {
    console.error(err);
    showToast("Lỗi khi đọc/lưu file: " + err.message, "error");
  } finally {
    progressEl.classList.add("hidden");
  }
});

// Tạo ghi chú tay mới
document.getElementById("btn-new-note").addEventListener("click", async () => {
  if (!state.currentSubjectId) return;
  const title = prompt("Nhập tên ghi chú mới:", `Ghi chú ${new Date().toLocaleDateString("vi-VN")}`);
  if (!title) return;
  const cleanName = title.endsWith(".md") ? title : `${title}.md`;
  const docId = await saveDocumentWithPages(state.currentSubjectId, cleanName, "md", [{ page: 1, text: `# ${title}\n\n` }], true);
  await loadDocuments(state.currentSubjectId);
  await openDocument(docId);
  enterNoteEditMode();
});

// =========================================================================
// 10. TRÌNH ĐỌC TÀI LIỆU & NHẢY ĐÚNG TRANG TRÍCH DẪN
// =========================================================================
function renderEmptyReader() {
  document.getElementById("reader-title").textContent = "Chưa mở tài liệu";
  document.getElementById("reader-meta").textContent = "Chọn hoặc tải file ở cột trái";
  document.getElementById("btn-edit-note").classList.add("hidden");
  document.getElementById("btn-save-note").classList.add("hidden");
  document.getElementById("note-editor-wrap").classList.add("hidden");
  document.getElementById("reader-content").classList.remove("hidden");
  document.getElementById("reader-content").innerHTML = `
    <div class="h-full flex flex-col items-center justify-center text-center text-slate-400 max-w-sm mx-auto">
      <p class="text-sm">Tải lên PDF, DOCX, TXT hoặc Markdown để bắt đầu học.</p>
    </div>`;
}

async function openDocument(docId, jumpToPage = null) {
  const docObj = state.documents.find((d) => d.id === docId);
  if (!docObj) return;
  state.currentDocId = docId;
  renderDocumentsList();

  document.getElementById("reader-title").textContent = docObj.name;
  document.getElementById("reader-meta").textContent = `${docObj.pageCount || 1} trang · Đã chuyển đổi Markdown gọn nhẹ`;
  document.getElementById("note-editor-wrap").classList.add("hidden");
  document.getElementById("reader-content").classList.remove("hidden");
  document.getElementById("btn-save-note").classList.add("hidden");
  document.getElementById("btn-edit-note").classList.toggle("hidden", !docObj.isNote);

  const readerEl = document.getElementById("reader-content");
  readerEl.innerHTML = `<div class="text-xs text-slate-400 text-center py-8">Đang tải nội dung tài liệu...</div>`;

  const pages = await loadDocumentPages(state.currentSubjectId, docId);
  const subj = getCurrentSubject();
  const extraClass = subj?.mode === "chinese" ? "chinese-font" : "";

  readerEl.innerHTML = pages
    .map(
      (p) => `
      <article id="reader-page-${p.page}" class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 md:p-5 shadow-sm">
        <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2 mb-3">
          <span class="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">Trang ${p.page}</span>
          <button type="button" class="ask-page-btn text-[11px] text-brand-600 dark:text-brand-400 hover:underline" data-ask-page="${p.page}">Hỏi AI về trang này</button>
        </div>
        <div class="markdown-body text-sm ${extraClass}">${renderMarkdownWithMathAndCitations(p.text)}</div>
      </article>`
    )
    .join("");

  applyKatex(readerEl);

  if (jumpToPage) {
    const target = document.getElementById(`reader-page-${jumpToPage}`);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      target.classList.add("page-flash");
      setTimeout(() => target.classList.remove("page-flash"), 2100);
    }
  }
}

document.getElementById("reader-content").addEventListener("click", (e) => {
  const btn = e.target.closest(".ask-page-btn");
  if (!btn) return;
  const p = btn.dataset.askPage;
  const docObj = state.documents.find((d) => d.id === state.currentDocId);
  const input = document.getElementById("chat-input");
  input.value = `Giải thích dễ hiểu nội dung ở trang ${p} của tài liệu "${docObj?.name || ""}"`;
  document.getElementById("page-from").value = p;
  document.getElementById("page-to").value = p;
  if (window.innerWidth < 1024) switchMobileTab("chat");
  input.focus();
});

// Chỉnh sửa ghi chú tay
async function enterNoteEditMode() {
  const pages = await loadDocumentPages(state.currentSubjectId, state.currentDocId);
  document.getElementById("note-editor-textarea").value = pages.map((p) => p.text).join("\n\n");
  document.getElementById("reader-content").classList.add("hidden");
  document.getElementById("note-editor-wrap").classList.remove("hidden");
  document.getElementById("btn-edit-note").classList.add("hidden");
  document.getElementById("btn-save-note").classList.remove("hidden");
}

document.getElementById("btn-edit-note").addEventListener("click", enterNoteEditMode);
document.getElementById("btn-save-note").addEventListener("click", async () => {
  const text = document.getElementById("note-editor-textarea").value;
  const pages = splitTextIntoLogicalPages(text, 2600);
  const docRef = docsCol(state.currentSubjectId).doc(state.currentDocId);
  const oldChunks = await docRef.collection("chunks").get();
  for (const c of oldChunks.docs) await c.ref.delete();
  const CHUNK_SIZE = 15;
  const chunkCount = Math.ceil(pages.length / CHUNK_SIZE);
  for (let i = 0; i < chunkCount; i++) {
    await docRef.collection("chunks").doc(`chunk_${i}`).set({
      index: i,
      pages: pages.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)
    });
  }
  await docRef.update({ pageCount: pages.length, chunkCount });
  state.docPagesCache[state.currentDocId] = pages;
  await loadDocuments(state.currentSubjectId);
  await openDocument(state.currentDocId);
  showToast("Đã lưu ghi chú", "success");
});

document.getElementById("btn-clear-page-range").addEventListener("click", () => {
  document.getElementById("page-from").value = "";
  document.getElementById("page-to").value = "";
});

// =========================================================================
// 11. BỘ LỌC TRANG THÔNG MINH (CHỐNG HẾT TOKEN CHO SÁCH 150+ TRANG)
// =========================================================================
function tokenizeMultilingual(text = "") {
  const lower = text.toLowerCase();
  const tokens = [];
  // Từ tiếng Việt / Anh / số
  const latinWords = lower.match(/[\p{L}\p{N}]{2,}/gu) || [];
  tokens.push(...latinWords);
  // Ký tự & cặp chữ Hán (hỗ trợ tìm kiếm tiếng Trung chuẩn xác)
  const cjk = lower.match(/[\u4e00-\u9fff]/g) || [];
  for (let i = 0; i < cjk.length; i++) {
    tokens.push(cjk[i]);
    if (i + 1 < cjk.length) tokens.push(cjk[i] + cjk[i + 1]);
  }
  return tokens;
}

async function buildSmartDocumentContext(query) {
  const sourceMode = document.getElementById("chat-source-mode").value;
  if (sourceMode === "none") return { contextText: "", statusLabel: "Kiến thức ngoài" };

  let targetDocs = [];
  if (sourceMode === "current") {
    const cur = state.documents.find((d) => d.id === state.currentDocId);
    if (cur) targetDocs = [cur];
  } else if (sourceMode === "all") {
    targetDocs = [...state.documents];
  } else {
    targetDocs = state.documents.filter((d) => d.pinned);
  }

  if (targetDocs.length === 0) return { contextText: "", statusLabel: "Chưa tick tài liệu" };

  const pFrom = parseInt(document.getElementById("page-from").value, 10) || null;
  const pTo = parseInt(document.getElementById("page-to").value, 10) || null;

  let allPages = [];
  for (const d of targetDocs) {
    const pages = await loadDocumentPages(state.currentSubjectId, d.id);
    for (const p of pages) {
      if (pFrom && p.page < pFrom) continue;
      if (pTo && p.page > pTo) continue;
      allPages.push({ docName: d.name, page: p.page, text: p.text });
    }
  }

  if (allPages.length === 0) return { contextText: "", statusLabel: "Không có trang trong khoảng lọc" };

  const totalChars = allPages.reduce((sum, p) => sum + p.text.length, 0);
  const MAX_CHARS = 32000; // Gọn nhẹ, an toàn cho mọi API miễn phí

  let selectedPages = [];
  if (totalChars <= MAX_CHARS) {
    selectedPages = allPages;
  } else {
    // Chấm điểm mức độ liên quan để nhặt ra các trang đắt giá nhất từ sách dày 150+ trang
    const qTokens = tokenizeMultilingual(query);
    const qSet = new Set(qTokens);
    const isOverviewQuery = /(tóm tắt|dàn ý|lộ trình|kế hoạch|kiểm tra|thi|tổng hợp|mục lục|chương)/i.test(query);

    const scored = allPages.map((p, idx) => {
      const pTokens = tokenizeMultilingual(p.text);
      let score = 0;
      for (const t of pTokens) {
        if (qSet.has(t)) score += t.length >= 2 ? 2 : 1;
      }
      // Ưu tiên mục lục / trang đầu khi hỏi tổng quan hoặc lập lộ trình
      if (isOverviewQuery && p.page <= 3) score += 8;
      // Normalize nhẹ theo độ dài
      const normScore = score / Math.sqrt(pTokens.length + 20);
      return { ...p, idx, score: normScore };
    });

    scored.sort((a, b) => b.score - a.score);

    let accChars = 0;
    const picked = [];
    for (const item of scored) {
      if (picked.length >= 10 || accChars + item.text.length > MAX_CHARS) break;
      if (item.score > 0 || picked.length < 6) {
        picked.push(item);
        accChars += item.text.length;
      }
    }

    // Nếu là câu hỏi lập lộ trình / tổng quan trên sách rất dày, lấy rải đều thêm vài trang đại diện
    if (isOverviewQuery && picked.length < 8 && allPages.length > 10) {
      const step = Math.floor(allPages.length / 6);
      for (let i = 0; i < allPages.length && accChars < MAX_CHARS; i += step) {
        if (!picked.some((x) => x.idx === i)) {
          picked.push({ ...allPages[i], idx: i });
          accChars += allPages[i].text.length;
        }
      }
    }

    selectedPages = picked.sort((a, b) => a.idx - b.idx);
  }

  const contextText = selectedPages
    .map((p) => `--- [NGUỒN: ${p.docName} - tr. ${p.page}] ---\n${p.text}`)
    .join("\n\n");

  const statusLabel =
    selectedPages.length < allPages.length
      ? `Nạp ${selectedPages.length}/${allPages.length} trang liên quan`
      : `Nạp ${selectedPages.length} trang`;

  return { contextText, statusLabel };
}

// =========================================================================
// 12. UNIFIED AI ADAPTER + AUTO-FALLBACK + TẢI DANH SÁCH MODEL
// =========================================================================
async function loadMyProviders() {
  const snap = await memberConfigRef(state.userEmail).get();
  if (snap.exists && Array.isArray(snap.data().providers)) {
    state.myProviders = snap.data().providers;
  } else {
    state.myProviders = getDefaultProviders();
  }
}

function renderProviderDropdown() {
  const select = document.getElementById("chat-provider-select");
  const activeProviders = state.myProviders.filter((p) => p.enabled && p.apiKey && p.apiKey.trim());
  const options = [
    `<option value="auto">Tự động (Dự phòng 1→3)</option>`,
    ...activeProviders.map((p) => `<option value="${p.id}">${escapeHtml(p.name.replace(/^\d+\.\s*/, ""))} (${escapeHtml(p.model)})</option>`)
  ];
  select.innerHTML = options.join("");
}

function buildSystemPrompt(subjectMode, roleMode, hasDocs) {
  const modePrompt =
    subjectMode === "engineering"
      ? "Chuyên ngành của người học là Kỹ thuật. Hãy giải thích logic, rõ bản chất từng bước, trình bày công thức toán học bằng LaTeX ($...$ hoặc $$...$$), code rõ ràng, và cảnh báo những lỗi dễ nhầm về đơn vị/dấu."
      : subjectMode === "chinese"
      ? "Chuyên ngành của người học là Ngôn ngữ Trung. Khi đề cập từ vựng hoặc câu tiếng Trung, luôn trình bày rõ: Chữ Hán + (Pinyin có dấu thanh) + Nghĩa tiếng Việt, kèm phân tích ngữ pháp/cách dùng tự nhiên."
      : "Giải thích rõ ràng, mạch lạc bằng tiếng Việt.";

  const rolePrompt = {
    normal: "Trả lời chi tiết, trực quan, dễ hiểu.",
    deep: "Đóng vai gia sư gợi mở (Socratic): KHÔNG đưa đáp án cuối ngay cho bài tập; hãy dẫn dắt từng bước và đặt 1-2 câu hỏi gợi ý để người học tự tư duy hiểu sâu bản chất.",
    cram: "Chế độ ÔN THI CẤP TỐC: Trả lời siêu cô đọng bằng gạch đầu dòng trọng tâm, công thức/từ khóa ăn điểm, bỏ qua rườm rà.",
    examiner: "Đóng vai Giám khảo chấm bài khó tính: Chấm điểm/nhận xét thẳng thắn, chỉ ra lỗ hổng kiến thức và cách sửa để đạt điểm tối đa."
  }[roleMode] || "";

  const citationRule = hasDocs
    ? `QUY TẮC TRÍCH DẪN BẮT BUỘC: Bám sát các đoạn tài liệu được cung cấp. Sau mỗi ý lấy từ tài liệu, gắn trích dẫn đúng định dạng [Tên file - tr. X] (ví dụ: [GiaoTrinh.pdf - tr. 12]). Không bịa số trang.`
    : "";

  const studyPlanRule = `LỘ TRÌNH TỰ ĐỘNG: Nếu người dùng nhắc tới lịch thi/kiểm tra sắp tới (ví dụ "3 ngày nữa có bài kiểm tra") hoặc nhờ lập lịch ôn tập, bên cạnh phần tư vấn dễ đọc, hãy LUÔN thêm ở cuối câu trả lời đúng 1 khối JSON theo định dạng sau để ứng dụng tự tạo bảng tiến độ (không thêm ghi chú bên trong khối JSON):
\`\`\`studyplan
{
  "title": "Ôn kiểm tra Chương 1-3",
  "days": [
    { "dayLabel": "Hôm nay", "tasks": ["Đọc hiểu trọng tâm chương 1", "Làm 5 bài tập mẫu"] },
    { "dayLabel": "Ngày mai", "tasks": ["Ôn chương 2 & ghi chú phần hay nhầm"] },
    { "dayLabel": "Ngày mốt", "tasks": ["Tổng ôn nhanh & tự kiểm tra lại"] }
  ]
}
\`\`\``;

  return `Bạn là trợ lý học tập thông minh StudyHub AI, giao tiếp hoàn toàn bằng tiếng Việt.\n${modePrompt}\n${rolePrompt}\n${citationRule}\n${studyPlanRule}`;
}

async function callGeminiAPI(provider, systemPrompt, history, userPrompt) {
  const url = `${provider.baseUrl.replace(/\/$/, "")}/models/${encodeURIComponent(provider.model)}:generateContent?key=${encodeURIComponent(provider.apiKey.trim())}`;

  const contents = [];
  for (const m of history) {
    const role = m.role === "assistant" ? "model" : "user";
    if (contents.length > 0 && contents[contents.length - 1].role === role) {
      contents[contents.length - 1].parts[0].text += "\n\n" + m.content;
    } else {
      contents.push({ role, parts: [{ text: m.content }] });
    }
  }
  if (contents.length > 0 && contents[contents.length - 1].role === "user") {
    contents[contents.length - 1].parts[0].text += "\n\n" + userPrompt;
  } else {
    contents.push({ role: "user", parts: [{ text: userPrompt }] });
  }

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature: 0.4 }
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
  if (!text) throw new Error("Gemini không trả về nội dung.");
  return text;
}

async function callOpenAICompatAPI(provider, systemPrompt, history, userPrompt) {
  const url = `${provider.baseUrl.replace(/\/$/, "")}/chat/completions`;
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${provider.apiKey.trim()}`
  };
  if (provider.baseUrl.includes("openrouter.ai")) {
    headers["HTTP-Referer"] = window.location.origin;
    headers["X-Title"] = "StudyHub AI";
  }

  const messages = [
    { role: "system", content: systemPrompt },
    ...history.map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content })),
    { role: "user", content: userPrompt }
  ];

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ model: provider.model, messages, temperature: 0.4 })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
  const text = data.choices?.[0]?.message?.content || "";
  if (!text) throw new Error("Mô hình không trả về nội dung.");
  return text;
}

async function callAIWithAutoFallback(selectedProviderId, systemPrompt, history, userPrompt) {
  const configured = state.myProviders.filter((p) => p.enabled && p.apiKey && p.apiKey.trim());
  if (configured.length === 0) {
    throw new Error("Chưa có API Key nào được cấu hình. Hãy mở Cài đặt (biểu tượng bánh răng) để nhập API miễn phí.");
  }

  let queue = [...configured];
  if (selectedProviderId !== "auto") {
    const preferred = configured.find((p) => p.id === selectedProviderId);
    if (preferred) queue = [preferred, ...configured.filter((p) => p.id !== selectedProviderId)];
  }

  const errors = [];
  for (let i = 0; i < queue.length; i++) {
    const provider = queue[i];
    try {
      const reply =
        provider.type === "gemini"
          ? await callGeminiAPI(provider, systemPrompt, history, userPrompt)
          : await callOpenAICompatAPI(provider, systemPrompt, history, userPrompt);
      return { reply, providerName: `${provider.name.replace(/^\d+\.\s*/, "")} · ${provider.model}`, switched: i > 0 };
    } catch (err) {
      errors.push(`${provider.name}: ${err.message}`);
      if (i + 1 < queue.length) {
        showToast(`${provider.name.replace(/^\d+\.\s*/, "")} tạm lỗi/hết lượt → Tự đổi sang ${queue[i + 1].name.replace(/^\d+\.\s*/, "")}...`, "warn");
      }
    }
  }
  throw new Error("Tất cả các mô hình đều gặp lỗi:\n" + errors.join("\n"));
}

// =========================================================================
// 13. CHAT, TRÍCH DẪN BẤM NHẢY TRANG & LỘ TRÌNH TỰ ĐỘNG
// =========================================================================
async function loadMessages(subjectId) {
  const snap = await messagesCol(subjectId).orderBy("createdAt", "asc").get();
  state.messages = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderMessages();
}

function renderMessages() {
  const box = document.getElementById("chat-messages");
  const subj = getCurrentSubject();
  const extraClass = subj?.mode === "chinese" ? "chinese-font" : "";

  if (state.messages.length === 0) {
    box.innerHTML = `
      <div class="h-full flex flex-col items-center justify-center text-center text-slate-400 px-4">
        <p class="text-sm font-medium text-slate-500 dark:text-slate-300 mb-1">Sẵn sàng đồng hành học tập!</p>
        <p class="text-xs">Hãy hỏi bất kỳ câu hỏi nào về tài liệu đang chọn, hoặc nhắn <em>"3 ngày nữa mình có bài kiểm tra"</em> để AI tự tạo lịch ôn tập.</p>
      </div>`;
    return;
  }

  box.innerHTML = state.messages
    .map((m, idx) => {
      if (m.role === "user") {
        return `
          <div class="flex justify-end">
            <div class="max-w-[85%] rounded-2xl rounded-tr-sm bg-brand-600 text-white px-3.5 py-2.5 text-sm whitespace-pre-wrap">${escapeHtml(m.content)}</div>
          </div>`;
      }
      return `
        <div class="space-y-1.5">
          <div class="flex items-center gap-1.5 text-[11px] text-slate-500">
            <span class="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 font-medium">${escapeHtml(m.modelUsed || "AI")}</span>
            ${m.planCreated ? `<button type="button" class="open-home-plan-btn px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-medium">✓ Đã tạo lộ trình (Xem)</button>` : ""}
          </div>
          <div class="rounded-2xl rounded-tl-sm bg-slate-100 dark:bg-slate-800/80 px-3.5 py-3 text-sm markdown-body ${extraClass}">
            ${renderMarkdownWithMathAndCitations(m.content)}
          </div>
          <div class="flex items-center gap-2 pl-1 text-[11px] text-slate-500">
            <button type="button" class="msg-pin-note-btn hover:text-brand-600 flex items-center gap-1" data-msg-idx="${idx}">📌 Ghim vào sổ tay</button>
            <button type="button" class="msg-copy-btn hover:text-brand-600 flex items-center gap-1" data-msg-idx="${idx}">📋 Sao chép</button>
          </div>
        </div>`;
    })
    .join("");

  applyKatex(box);
  box.scrollTop = box.scrollHeight;
}

// Xử lý bấm nút trích dẫn nhảy trang / ghim ghi chú / sao chép / mở lộ trình
document.getElementById("chat-messages").addEventListener("click", async (e) => {
  const citeBtn = e.target.closest(".citation-btn");
  if (citeBtn) {
    const fileQuery = citeBtn.dataset.file.toLowerCase();
    const pageNum = parseInt(citeBtn.dataset.page, 10);
    const matchDoc = state.documents.find(
      (d) => d.name.toLowerCase() === fileQuery || d.name.toLowerCase().includes(fileQuery) || fileQuery.includes(d.name.toLowerCase())
    );
    if (matchDoc) {
      await openDocument(matchDoc.id, pageNum);
      if (window.innerWidth < 1024) switchMobileTab("reader");
    } else {
      showToast(`Không tìm thấy file "${citeBtn.dataset.file}" trong môn này`, "warn");
    }
    return;
  }

  if (e.target.closest(".open-home-plan-btn")) {
    switchMainView("home");
    return;
  }

  const copyBtn = e.target.closest(".msg-copy-btn");
  if (copyBtn) {
    const m = state.messages[Number(copyBtn.dataset.msgIdx)];
    if (m) {
      await navigator.clipboard.writeText(m.content);
      showToast("Đã sao chép câu trả lời", "success");
    }
    return;
  }

  const pinBtn = e.target.closest(".msg-pin-note-btn");
  if (pinBtn) {
    const m = state.messages[Number(pinBtn.dataset.msgIdx)];
    if (m) await pinAnswerToNotebook(m.content);
  }
});

async function pinAnswerToNotebook(content) {
  if (!state.currentSubjectId) return;
  const notebookName = "Sổ tay ghi chú.md";
  const existing = state.documents.find((d) => d.name === notebookName && d.isNote);
  const stamp = `\n\n---\n### Ghim lúc ${new Date().toLocaleString("vi-VN")}\n\n${content.replace(/```studyplan[\s\S]*?```/g, "").trim()}`;

  if (existing) {
    const pages = await loadDocumentPages(state.currentSubjectId, existing.id);
    const combined = pages.map((p) => p.text).join("\n\n") + stamp;
    const newPages = splitTextIntoLogicalPages(combined, 2600);
    const docRef = docsCol(state.currentSubjectId).doc(existing.id);
    const oldChunks = await docRef.collection("chunks").get();
    for (const c of oldChunks.docs) await c.ref.delete();
    await docRef.collection("chunks").doc("chunk_0").set({ index: 0, pages: newPages });
    await docRef.update({ pageCount: newPages.length, chunkCount: 1 });
    state.docPagesCache[existing.id] = newPages;
    if (state.currentDocId === existing.id) await openDocument(existing.id);
  } else {
    await saveDocumentWithPages(state.currentSubjectId, notebookName, "md", splitTextIntoLogicalPages(`# Sổ tay ghi chú${stamp}`, 2600), true);
    await loadDocuments(state.currentSubjectId);
  }
  showToast("Đã ghim vào Sổ tay ghi chú!", "success");
}

async function tryExtractAndSaveStudyPlan(replyText) {
  const match = replyText.match(/```studyplan\s*([\s\S]*?)```/);
  if (!match) return false;
  try {
    const parsed = JSON.parse(match[1].trim());
    if (!parsed.days || !Array.isArray(parsed.days)) return false;
    const subj = getCurrentSubject();
    const formattedDays = parsed.days.map((d, dIdx) => ({
      dayLabel: d.dayLabel || `Ngày ${dIdx + 1}`,
      tasks: (d.tasks || []).map((t, tIdx) => ({
        id: `t_${dIdx}_${tIdx}`,
        text: typeof t === "string" ? t : t.text || "",
        done: false
      }))
    }));
    await plansCol().add({
      subjectId: state.currentSubjectId,
      subjectName: subj?.name || "Chung",
      title: parsed.title || "Lộ trình ôn tập",
      days: formattedDays,
      createdAt: Date.now()
    });
    await loadPlans();
    showToast("Đã tự động lưu Lộ trình ôn tập vào mục Hôm nay!", "success");
    return true;
  } catch (e) {
    console.warn("Không parse được JSON lộ trình:", e);
    return false;
  }
}

async function handleSendChat(customText = null) {
  if (state.isSending || !state.currentSubjectId) return;
  const inputEl = document.getElementById("chat-input");
  const text = (customText !== null ? customText : inputEl.value).trim();
  if (!text) return;

  inputEl.value = "";
  state.isSending = true;
  const sendBtn = document.getElementById("btn-send-chat");
  sendBtn.disabled = true;

  try {
    // Lưu câu hỏi người dùng
    const userMsg = { role: "user", content: text, createdAt: Date.now() };
    await messagesCol(state.currentSubjectId).add(userMsg);
    state.messages.push(userMsg);
    renderMessages();

    // Hiển thị bong bóng đang suy nghĩ
    const box = document.getElementById("chat-messages");
    const loadingEl = document.createElement("div");
    loadingEl.id = "ai-loading-bubble";
    loadingEl.className = "text-xs text-slate-500 flex items-center gap-2 py-2";
    loadingEl.textContent = "Đang tìm trang liên quan & hỏi AI...";
    box.appendChild(loadingEl);
    box.scrollTop = box.scrollHeight;

    // Lọc tài liệu thông minh
    const { contextText, statusLabel } = await buildSmartDocumentContext(text);
    document.getElementById("context-status-pill").textContent = statusLabel;

    const subj = getCurrentSubject();
    const roleMode = document.getElementById("chat-role-select").value;
    const providerId = document.getElementById("chat-provider-select").value;
    const systemPrompt = buildSystemPrompt(subj?.mode || "general", roleMode, Boolean(contextText));

    const recentHistory = state.messages.slice(-11, -1); // Giữ 10 tin nhắn gần nhất để đổi model vẫn mượt ngữ cảnh
    const finalUserPrompt = contextText
      ? `Dưới đây là các đoạn trích từ tài liệu học tập của tôi:\n\n${contextText}\n\n---\nCâu hỏi của tôi: ${text}`
      : text;

    const { reply, providerName } = await callAIWithAutoFallback(providerId, systemPrompt, recentHistory, finalUserPrompt);
    loadingEl.remove();

    const planCreated = await tryExtractAndSaveStudyPlan(reply);
    const aiMsg = { role: "assistant", content: reply, modelUsed: providerName, planCreated, createdAt: Date.now() };
    await messagesCol(state.currentSubjectId).add(aiMsg);
    state.messages.push(aiMsg);
    renderMessages();
  } catch (err) {
    document.getElementById("ai-loading-bubble")?.remove();
    showToast(err.message, "error");
    state.messages.push({ role: "assistant", content: `⚠️ **Lỗi:** ${err.message}`, modelUsed: "Hệ thống", createdAt: Date.now() });
    renderMessages();
  } finally {
    state.isSending = false;
    sendBtn.disabled = false;
  }
}

document.getElementById("btn-send-chat").addEventListener("click", () => handleSendChat());
document.getElementById("chat-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    handleSendChat();
  }
});

document.querySelectorAll("[data-quick-prompt]").forEach((btn) => {
  btn.addEventListener("click", () => handleSendChat(btn.dataset.quickPrompt));
});

document.getElementById("btn-clear-chat").addEventListener("click", async () => {
  if (!state.currentSubjectId || !confirm("Xóa toàn bộ lịch sử chat của môn học này?")) return;
  const snap = await messagesCol(state.currentSubjectId).get();
  for (const d of snap.docs) await d.ref.delete();
  state.messages = [];
  renderMessages();
  showToast("Đã xóa lịch sử chat", "info");
});

// =========================================================================
// 14. TRANG CHỦ ("HÔM NAY HỌC GÌ") & LỘ TRÌNH ÔN TẬP
// =========================================================================
async function loadPlans() {
  const snap = await plansCol().orderBy("createdAt", "desc").get();
  state.plans = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderHomeView();
}

function renderHomeView() {
  const subjGrid = document.getElementById("home-subjects-grid");
  if (state.subjects.length === 0) {
    subjGrid.innerHTML = `<p class="text-sm text-slate-400">Chưa có môn học nào.</p>`;
  } else {
    subjGrid.innerHTML = state.subjects
      .map(
        (s) => `
        <button type="button" data-open-subject="${s.id}" class="text-left p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-brand-500 transition shadow-sm">
          <div class="font-semibold text-sm mb-1 truncate">${escapeHtml(s.name)}</div>
          <div class="text-xs text-slate-500">${s.mode === "engineering" ? "Kỹ thuật" : s.mode === "chinese" ? "Ngôn ngữ Trung" : "Tổng hợp"} · Bấm để học tiếp →</div>
        </button>`
      )
      .join("");
  }

  const plansEl = document.getElementById("home-plans-list");
  if (state.plans.length === 0) {
    plansEl.innerHTML = `
      <div class="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-center text-sm text-slate-500">
        Chưa có lộ trình nào. Vào một môn học và bấm nút <strong>"Lập lộ trình 3 ngày"</strong> (hoặc nhắn lịch kiểm tra của bạn cho AI) để tự tạo tiến độ tại đây.
      </div>`;
    return;
  }

  plansEl.innerHTML = state.plans
    .map((plan) => {
      const totalTasks = plan.days.reduce((s, d) => s + (d.tasks?.length || 0), 0);
      const doneTasks = plan.days.reduce((s, d) => s + (d.tasks?.filter((t) => t.done).length || 0), 0);
      const percent = totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0;

      return `
        <div class="p-4 md:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span class="text-[11px] font-medium px-2 py-0.5 rounded-full bg-brand-50 dark:bg-brand-950 text-brand-700 dark:text-brand-300">${escapeHtml(plan.subjectName)}</span>
              <h4 class="font-bold text-base mt-1">${escapeHtml(plan.title)}</h4>
            </div>
            <div class="flex items-center gap-3">
              <span class="text-xs font-semibold text-emerald-600 dark:text-emerald-400">${doneTasks}/${totalTasks} (${percent}%)</span>
              <button type="button" class="del-plan-btn text-xs text-slate-400 hover:text-red-500" data-del-plan="${plan.id}">Xóa</button>
            </div>
          </div>

          <div class="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div class="h-full bg-emerald-500 transition-all" style="width: ${percent}%"></div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
            ${plan.days
              .map(
                (day, dIdx) => `
                <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 space-y-2">
                  <div class="text-xs font-bold text-brand-600 dark:text-brand-400">${escapeHtml(day.dayLabel)}</div>
                  <div class="space-y-1.5">
                    ${(day.tasks || [])
                      .map(
                        (t, tIdx) => `
                        <label class="flex items-start gap-2 text-xs cursor-pointer">
                          <input type="checkbox" class="plan-task-cb mt-0.5 accent-emerald-600" data-plan-id="${plan.id}" data-day-idx="${dIdx}" data-task-idx="${tIdx}" ${t.done ? "checked" : ""} />
                          <span class="${t.done ? "line-through text-slate-400" : ""}">${escapeHtml(t.text)}</span>
                        </label>`
                      )
                      .join("")}
                  </div>
                </div>`
              )
              .join("")}
          </div>
        </div>`;
    })
    .join("");
}

document.getElementById("home-subjects-grid").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-open-subject]");
  if (!btn) return;
  await selectSubject(btn.dataset.openSubject);
  switchMainView("study");
});

document.getElementById("home-plans-list").addEventListener("click", async (e) => {
  const delBtn = e.target.closest(".del-plan-btn");
  if (delBtn) {
    if (!confirm("Xóa lộ trình này?")) return;
    await plansCol().doc(delBtn.dataset.delPlan).delete();
    await loadPlans();
    return;
  }

  const cb = e.target.closest(".plan-task-cb");
  if (cb) {
    const plan = state.plans.find((p) => p.id === cb.dataset.planId);
    if (!plan) return;
    plan.days[Number(cb.dataset.dayIdx)].tasks[Number(cb.dataset.taskIdx)].done = cb.checked;
    await plansCol().doc(plan.id).update({ days: plan.days });
    renderHomeView();
  }
});

// =========================================================================
// 15. CÀI ĐẶT, QUẢN LÝ API CHO 2 THÀNH VIÊN & SAO LƯU JSON
// =========================================================================
async function openSettingsModal() {
  document.getElementById("modal-settings").classList.remove("hidden");
  const adminBox = document.getElementById("admin-member-switcher");
  const partnerNotice = document.getElementById("partner-api-notice");

  if (state.isAdmin) {
    adminBox.classList.remove("hidden");
    partnerNotice.classList.add("hidden");
    document.getElementById("btn-edit-self-api").textContent = `API của tôi (${ADMIN_EMAIL})`;
    document.getElementById("btn-edit-partner-api").textContent = `API người yêu (${PARTNER_EMAIL})`;
    await loadMemberConfigForEditing(ADMIN_EMAIL);
  } else {
    adminBox.classList.add("hidden");
    partnerNotice.classList.remove("hidden");
    await loadMemberConfigForEditing(state.userEmail);
  }
}

async function loadMemberConfigForEditing(targetEmail) {
  state.adminTargetEmail = targetEmail;
  const selfBtn = document.getElementById("btn-edit-self-api");
  const partnerBtn = document.getElementById("btn-edit-partner-api");
  const activeStyle = "bg-brand-600 text-white border-brand-600";
  const idleStyle = "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700";

  selfBtn.className = `flex-1 py-2 px-3 rounded-lg text-xs font-medium border transition ${targetEmail === ADMIN_EMAIL ? activeStyle : idleStyle}`;
  partnerBtn.className = `flex-1 py-2 px-3 rounded-lg text-xs font-medium border transition ${targetEmail === PARTNER_EMAIL ? activeStyle : idleStyle}`;

  const snap = await memberConfigRef(targetEmail).get();
  state.editingProviders =
    snap.exists && Array.isArray(snap.data().providers)
      ? JSON.parse(JSON.stringify(snap.data().providers))
      : getDefaultProviders();
  renderProvidersSettingsUI();
}

function renderProvidersSettingsUI() {
  const wrap = document.getElementById("providers-settings-list");
  wrap.innerHTML = state.editingProviders
    .map(
      (p, idx) => `
      <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 space-y-2.5" data-provider-idx="${idx}">
        <div class="flex items-center justify-between gap-2">
          <label class="flex items-center gap-2 text-xs font-bold">
            <input type="checkbox" class="prov-enabled accent-brand-600" ${p.enabled ? "checked" : ""} />
            <span>${escapeHtml(p.name)}</span>
          </label>
          <span class="text-[10px] px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 uppercase">${p.type}</span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div>
            <label class="block text-[11px] text-slate-500 mb-1">API Key</label>
            <input type="password" class="prov-apikey w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" value="${escapeHtml(p.apiKey || "")}" placeholder="Dán API Key vào đây..." />
          </div>
          <div>
            <label class="block text-[11px] text-slate-500 mb-1">Model ID (tự nhập hoặc bấm tải)</label>
            <div class="flex gap-1">
              <input type="text" class="prov-model flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" value="${escapeHtml(p.model || "")}" />
              <button type="button" class="prov-fetch-models px-2 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-brand-600 hover:text-white text-[11px] font-medium shrink-0 transition" data-fetch-idx="${idx}">Tải model</button>
            </div>
          </div>
        </div>
        <select class="prov-model-picker hidden w-full text-xs px-2.5 py-1.5 rounded-lg border border-brand-300 dark:border-brand-800 bg-white dark:bg-slate-900"></select>
      </div>`
    )
    .join("");
}

// Fetch danh sách model trực tiếp từ API (không hardcode model cũ)
document.getElementById("providers-settings-list").addEventListener("click", async (e) => {
  const btn = e.target.closest(".prov-fetch-models");
  if (!btn) return;
  const idx = Number(btn.dataset.fetchIdx);
  const card = btn.closest("[data-provider-idx]");
  const apiKey = card.querySelector(".prov-apikey").value.trim();
  const prov = state.editingProviders[idx];

  if (!apiKey) return showToast("Hãy dán API Key trước rồi bấm Tải model", "warn");
  btn.textContent = "Đang tải...";

  try {
    let models = [];
    if (prov.type === "gemini") {
      const res = await fetch(`${prov.baseUrl}/models?key=${encodeURIComponent(apiKey)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
      models = (data.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map((m) => m.name.replace("models/", ""))
        .sort();
    } else {
      const res = await fetch(`${prov.baseUrl}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
      models = (data.data || []).map((m) => m.id).sort();
      // Với OpenRouter, ưu tiên đưa các model :free lên đầu danh sách
      if (prov.baseUrl.includes("openrouter.ai")) {
        const free = models.filter((m) => m.includes(":free"));
        const paid = models.filter((m) => !m.includes(":free"));
        models = [...free, ...paid];
      }
    }

    const picker = card.querySelector(".prov-model-picker");
    picker.innerHTML =
      `<option value="">-- Chọn từ ${models.length} model khả dụng --</option>` +
      models.slice(0, 120).map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");
    picker.classList.remove("hidden");
    picker.onchange = () => {
      if (picker.value) card.querySelector(".prov-model").value = picker.value;
    };
    showToast(`Đã tải ${models.length} model từ API!`, "success");
  } catch (err) {
    showToast("Không tải được danh sách model: " + err.message, "error");
  } finally {
    btn.textContent = "Tải model";
  }
});

document.getElementById("btn-edit-self-api").addEventListener("click", () => loadMemberConfigForEditing(ADMIN_EMAIL));
document.getElementById("btn-edit-partner-api").addEventListener("click", () => loadMemberConfigForEditing(PARTNER_EMAIL));
document.getElementById("btn-settings").addEventListener("click", openSettingsModal);
document.getElementById("btn-close-settings").addEventListener("click", () => document.getElementById("modal-settings").classList.add("hidden"));
document.getElementById("btn-cancel-settings").addEventListener("click", () => document.getElementById("modal-settings").classList.add("hidden"));

document.getElementById("btn-save-settings").addEventListener("click", async () => {
  const cards = document.querySelectorAll("#providers-settings-list [data-provider-idx]");
  cards.forEach((card) => {
    const idx = Number(card.dataset.providerIdx);
    state.editingProviders[idx].enabled = card.querySelector(".prov-enabled").checked;
    state.editingProviders[idx].apiKey = card.querySelector(".prov-apikey").value.trim();
    state.editingProviders[idx].model = card.querySelector(".prov-model").value.trim();
  });

  await memberConfigRef(state.adminTargetEmail).set({
    providers: state.editingProviders,
    updatedAt: Date.now()
  });

  if (state.adminTargetEmail === state.userEmail) {
    state.myProviders = JSON.parse(JSON.stringify(state.editingProviders));
    renderProviderDropdown();
  }
  showToast(`Đã lưu cấu hình API cho ${state.adminTargetEmail}`, "success");
  document.getElementById("modal-settings").classList.add("hidden");
});

// Xuất sao lưu JSON toàn bộ dữ liệu của tài khoản đang đăng nhập
document.getElementById("btn-export-backup").addEventListener("click", async () => {
  showToast("Đang gom dữ liệu để xuất sao lưu...", "info");
  const backup = { exportedAt: new Date().toISOString(), email: state.userEmail, plans: state.plans, subjects: [] };
  for (const s of state.subjects) {
    const docsSnap = await docsCol(s.id).get();
    const docs = [];
    for (const d of docsSnap.docs) {
      const pages = await loadDocumentPages(s.id, d.id);
      docs.push({ ...d.data(), pages });
    }
    const msgsSnap = await messagesCol(s.id).orderBy("createdAt", "asc").get();
    backup.subjects.push({ ...s, documents: docs, messages: msgsSnap.docs.map((m) => m.data()) });
  }
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `StudyHub-Backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  showToast("Đã tải file sao lưu JSON!", "success");
});

// =========================================================================
// 16. ĐIỀU HƯỚNG, SÁNG/TỐI & BỐ CỤC RESPONSIVE (PC 3 CỘT / MOBILE TAB)
// =========================================================================
function switchMainView(view) {
  state.mainView = view;
  document.getElementById("view-home").classList.toggle("hidden", view !== "home");
  document.getElementById("view-study").classList.toggle("hidden", view !== "study");

  const activeCls = "bg-white dark:bg-slate-900 shadow-sm text-brand-600 dark:text-brand-400";
  const idleCls = "text-slate-600 dark:text-slate-400";
  document.getElementById("nav-home").className = `px-2.5 py-1.5 rounded-md transition flex items-center gap-1 ${view === "home" ? activeCls : idleCls}`;
  document.getElementById("nav-study").className = `px-2.5 py-1.5 rounded-md transition flex items-center gap-1 ${view === "study" ? activeCls : idleCls}`;
  if (view === "home") renderHomeView();
  applyResponsiveLayout();
}

function switchMobileTab(tab) {
  state.mobileTab = tab;
  if (tab === "home") {
    switchMainView("home");
  } else {
    state.mainView = "study";
    document.getElementById("view-home").classList.add("hidden");
    document.getElementById("view-study").classList.remove("hidden");
  }
  document.querySelectorAll("[data-mobile-tab]").forEach((btn) => {
    const isAct = btn.dataset.mobileTab === tab;
    btn.classList.toggle("text-brand-600", isAct);
    btn.classList.toggle("text-slate-500", !isAct);
  });
  applyResponsiveLayout();
}

function applyResponsiveLayout() {
  const isDesktop = window.innerWidth >= 1024;
  const colLeft = document.getElementById("col-left");
  const colMid = document.getElementById("col-middle");
  const colRight = document.getElementById("col-right");

  if (isDesktop) {
    colLeft.classList.toggle("hidden", !state.colVisible.left);
    colMid.classList.toggle("hidden", !state.colVisible.middle);
    colRight.classList.toggle("hidden", !state.colVisible.right);
  } else {
    colLeft.classList.toggle("hidden", state.mobileTab !== "files");
    colMid.classList.toggle("hidden", state.mobileTab !== "reader");
    colRight.classList.toggle("hidden", state.mobileTab !== "chat");
  }
}

document.getElementById("nav-home").addEventListener("click", () => switchMainView("home"));
document.getElementById("nav-study").addEventListener("click", () => switchMainView("study"));
document.querySelectorAll("[data-mobile-tab]").forEach((b) => b.addEventListener("click", () => switchMobileTab(b.dataset.mobileTab)));
document.querySelectorAll("[data-toggle-col]").forEach((b) => {
  b.addEventListener("click", () => {
    const col = b.dataset.toggleCol;
    state.colVisible[col] = !state.colVisible[col];
    b.classList.toggle("opacity-40", !state.colVisible[col]);
    applyResponsiveLayout();
  });
});
window.addEventListener("resize", applyResponsiveLayout);

// Chế độ Sáng / Tối
function initTheme() {
  const saved = localStorage.getItem("studyhub_theme") || "light";
  document.documentElement.classList.toggle("dark", saved === "dark");
}
document.getElementById("btn-theme").addEventListener("click", () => {
  const isDark = document.documentElement.classList.toggle("dark");
  localStorage.setItem("studyhub_theme", isDark ? "dark" : "light");
});
initTheme();
switchMainView("study");
