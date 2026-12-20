// comments.js — Bilingual Paragraph, Quote & Chapter Comment System (Firebase Firestore)
// Hosted cleanly alongside static web reader; zero composite indexes required.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getFirestore,
  collection,
  addDoc,
  getDocs,
  query,
  orderBy,
  limit,
  serverTimestamp,
  doc,
  updateDoc,
  increment
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBY7bLtZy__XSs3sQSsmxuIujhrmn8XEs4",
  authDomain: "the-world-and-i.firebaseapp.com",
  projectId: "the-world-and-i",
  storageBucket: "the-world-and-i.firebasestorage.app",
  messagingSenderId: "863117423714",
  appId: "1:863117423714:web:c14c6f1ca2291f1fd44d3b",
  measurementId: "G-MBYXSCVWMR"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

const NICK_KEY = "tgvt_reader_nick";
const COOLDOWN_KEY = "tgvt_last_cmt_ts";
const LIKED_KEY = "tgvt_liked_cmts";
const HIDE_INLINE_KEY = "tgvt_hide_inline_cmt";
const COOLDOWN_MS = 15000; // 15s anti-spam cooldown

let currentCtx = { lang: "vi", chapterId: "ch1" };
let chapterCommentsMap = {}; // target ('chapter' | 'p0' | 'p1'...) -> array of comment objects
let activeDrawer = { target: null, quoteText: "", paraEl: null, isSentenceQuote: false };
let pendingSelection = null;
let inlineHidden = localStorage.getItem(HIDE_INLINE_KEY) === "1";

const UI = {
  vi: {
    toggleOn: "💬 Bình luận: Bật",
    toggleOff: "💬 Bình luận: Ẩn",
    quoteBtn: "💬 Bình luận câu này",
    drawerParaTitle: "Bình luận đoạn văn",
    drawerQuoteTitle: "Bình luận câu đã chọn",
    chapTitle: "Bình luận cuối chương",
    chapSub: "Bấm 💬 cạnh đoạn văn hoặc bôi đen một câu bất kỳ để bình luận",
    nickPh: "Biệt danh của bạn...",
    textPh: "Viết cảm nhận hoặc giả thuyết của bạn (tối đa 600 ký tự)...",
    send: "Gửi bình luận",
    sending: "Đang gửi...",
    loading: "Đang tải bình luận...",
    emptyPara: "Chưa có bình luận nào cho đoạn này. Hãy là người đầu tiên!",
    emptyChap: "Chưa có bình luận nào cho chương này. Bạn nghĩ sao về diễn biến vừa rồi?",
    reply: "Trả lời",
    justNow: "Vừa xong",
    anon: "Độc giả ẩn danh",
    cooldownMsg: (s) => `Vui lòng đợi ${s} giây trước khi gửi bình luận tiếp.`,
    permErr: "Chưa thể kết nối kho bình luận (vui lòng kiểm tra Firestore Rules trên Firebase).",
    netErr: "Không gửi được bình luận. Vui lòng kiểm tra mạng và thử lại."
  },
  en: {
    toggleOn: "💬 Notes: On",
    toggleOff: "💬 Notes: Off",
    quoteBtn: "💬 Comment on this line",
    drawerParaTitle: "Paragraph Comments",
    drawerQuoteTitle: "Comment on Selected Line",
    chapTitle: "Chapter Discussion",
    chapSub: "Tap 💬 beside any paragraph or highlight a sentence to comment",
    nickPh: "Your nickname...",
    textPh: "Share your thoughts or theories (max 600 chars)...",
    send: "Post Comment",
    sending: "Posting...",
    loading: "Loading comments...",
    emptyPara: "No comments on this paragraph yet. Be the first!",
    emptyChap: "No comments on this chapter yet. What did you think?",
    reply: "Reply",
    justNow: "Just now",
    anon: "Anonymous Reader",
    cooldownMsg: (s) => `Please wait ${s}s before posting again.`,
    permErr: "Comments are currently locked (please publish Firestore Rules in Firebase).",
    netErr: "Could not post comment. Please check your connection and try again."
  }
};

function t() {
  return UI[currentCtx.lang] || UI.vi;
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function getLikedSet() {
  try {
    return new Set(JSON.parse(localStorage.getItem(LIKED_KEY) || "[]"));
  } catch (_) {
    return new Set();
  }
}

function saveLikedSet(set) {
  try {
    localStorage.setItem(LIKED_KEY, JSON.stringify(Array.from(set).slice(-300)));
  } catch (_) {}
}

function formatTime(ts) {
  if (!ts) return t().justNow;
  const date = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return t().justNow;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return currentCtx.lang === "en" ? `${mins}m ago` : `${mins} phút trước`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return currentCtx.lang === "en" ? `${hrs}h ago` : `${hrs} giờ trước`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return currentCtx.lang === "en" ? `${days}d ago` : `${days} ngày trước`;
  return date.toLocaleDateString(currentCtx.lang === "en" ? "en-US" : "vi-VN");
}

function getDocKey() {
  return `${currentCtx.lang}_${currentCtx.chapterId}`;
}

function applyInlineVisibility() {
  document.body.classList.toggle("hide-inline-comments", inlineHidden);
  const btn = document.getElementById("btn-toggle-cmt");
  if (btn) btn.textContent = inlineHidden ? t().toggleOff : t().toggleOn;
}

function renderCommentCard(item, target) {
  const likedSet = getLikedSet();
  const isLiked = likedSet.has(item.id);
  const div = document.createElement("div");
  div.className = "cmt-item";
  div.innerHTML = `
    <div class="cmt-meta">
      <span class="cmt-author">${escapeHtml(item.author)}</span>
      <span class="cmt-time">${escapeHtml(formatTime(item.createdAt))}</span>
    </div>
    ${item.quote ? `<div class="cmt-quote-chip">“${escapeHtml(item.quote)}”</div>` : ""}
    <div class="cmt-body">${escapeHtml(item.text)}</div>
    <div class="cmt-actions">
      <button type="button" class="cmt-act-btn ${isLiked ? "liked" : ""}" data-act="like">♥ ${item.likes || 0}</button>
      <button type="button" class="cmt-act-btn" data-act="reply">${t().reply}</button>
    </div>
  `;

  const likeBtn = div.querySelector('[data-act="like"]');
  likeBtn.addEventListener("click", async () => {
    const ls = getLikedSet();
    if (ls.has(item.id)) return; // 1 like per device per comment
    ls.add(item.id);
    saveLikedSet(ls);
    item.likes = (item.likes || 0) + 1;
    likeBtn.classList.add("liked");
    likeBtn.textContent = `♥ ${item.likes}`;
    try {
      const ref = doc(db, "chapters", getDocKey(), "comments", item.id);
      await updateDoc(ref, { likes: increment(1) });
    } catch (_) {}
  });

  div.querySelector('[data-act="reply"]').addEventListener("click", () => {
    const targetTa = target === "chapter"
      ? document.getElementById("chap-cmt-text")
      : document.getElementById("drawer-cmt-text");
    if (targetTa) {
      targetTa.value = `@${item.author} ` + targetTa.value;
      targetTa.focus();
    }
  });

  return div;
}

function attachParagraphBubbles() {
  const paras = Array.from(document.querySelectorAll("#chapter-content p")).filter((p) => {
    const txt = (p.textContent || "").trim();
    return txt.length >= 18;
  });

  paras.forEach((p, idx) => {
    p.classList.add("commentable-p");
    p.dataset.pIndex = String(idx);
    const old = p.querySelector(".p-cmt-btn");
    if (old) old.remove();

    const target = `p${idx}`;
    const list = chapterCommentsMap[target] || [];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "p-cmt-btn" + (list.length > 0 ? " has-comments" : "");
    btn.setAttribute("aria-label", t().drawerParaTitle);
    btn.innerHTML = list.length > 0 ? `💬 ${list.length}` : `💬`;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const snippet = p.textContent.replace(/💬\s*\d*$/, "").trim();
      openDrawer(target, snippet.length > 170 ? snippet.slice(0, 170) + "…" : snippet, p, false);
    });
    p.appendChild(btn);
  });
}

function openDrawer(target, displayQuote, paraEl, isSentenceQuote) {
  if (activeDrawer.paraEl) activeDrawer.paraEl.classList.remove("has-active-drawer");
  activeDrawer = {
    target,
    quoteText: isSentenceQuote ? displayQuote : "",
    paraEl,
    isSentenceQuote
  };
  if (paraEl) paraEl.classList.add("has-active-drawer");

  const tr = t();
  document.getElementById("cmt-drawer-title").textContent = isSentenceQuote ? tr.drawerQuoteTitle : tr.drawerParaTitle;
  document.getElementById("cmt-drawer-quote").textContent = `“${displayQuote}”`;
  document.getElementById("drawer-cmt-nick").placeholder = tr.nickPh;
  document.getElementById("drawer-cmt-text").placeholder = tr.textPh;
  document.getElementById("drawer-cmt-submit").textContent = tr.send;
  document.getElementById("drawer-cmt-status").textContent = "";

  const savedNick = localStorage.getItem(NICK_KEY) || "";
  if (savedNick) document.getElementById("drawer-cmt-nick").value = savedNick;

  renderDrawerList();
  document.getElementById("cmt-drawer-backdrop").classList.add("open");
  document.getElementById("cmt-drawer").classList.add("open");
}

function closeDrawer() {
  document.getElementById("cmt-drawer-backdrop").classList.remove("open");
  document.getElementById("cmt-drawer").classList.remove("open");
  if (activeDrawer.paraEl) activeDrawer.paraEl.classList.remove("has-active-drawer");
}

function renderDrawerList() {
  const listEl = document.getElementById("cmt-drawer-list");
  listEl.innerHTML = "";
  const items = chapterCommentsMap[activeDrawer.target] || [];
  if (!items.length) {
    listEl.innerHTML = `<div class="cmt-empty">${t().emptyPara}</div>`;
    return;
  }
  items.forEach((item) => listEl.appendChild(renderCommentCard(item, activeDrawer.target)));
}

function renderChapterComments(errorMsg = "") {
  const tr = t();
  const items = chapterCommentsMap["chapter"] || [];
  document.getElementById("chap-cmt-title").textContent = `${tr.chapTitle} (${items.length})`;
  document.getElementById("chap-cmt-sub").textContent = tr.chapSub;
  document.getElementById("chap-cmt-nick").placeholder = tr.nickPh;
  document.getElementById("chap-cmt-text").placeholder = tr.textPh;
  document.getElementById("chap-cmt-submit").textContent = tr.send;

  const savedNick = localStorage.getItem(NICK_KEY) || "";
  const nickInput = document.getElementById("chap-cmt-nick");
  if (savedNick && !nickInput.value) nickInput.value = savedNick;

  const listEl = document.getElementById("chap-cmt-list");
  listEl.innerHTML = "";
  if (errorMsg) {
    listEl.innerHTML = `<div class="cmt-empty">${escapeHtml(errorMsg)}</div>`;
    return;
  }
  if (!items.length) {
    listEl.innerHTML = `<div class="cmt-empty">${tr.emptyChap}</div>`;
    return;
  }
  items.forEach((item) => listEl.appendChild(renderCommentCard(item, "chapter")));
}

async function loadCommentsForChapter(ctx) {
  if (!ctx || !ctx.chapterId) return;
  currentCtx = { lang: ctx.lang || "vi", chapterId: ctx.chapterId };
  chapterCommentsMap = {};
  closeDrawer();
  applyInlineVisibility();

  const listEl = document.getElementById("chap-cmt-list");
  if (listEl) listEl.innerHTML = `<div class="cmt-empty">${t().loading}</div>`;
  attachParagraphBubbles();

  try {
    const colRef = collection(db, "chapters", getDocKey(), "comments");
    const q = query(colRef, orderBy("createdAt", "desc"), limit(200));
    const snap = await getDocs(q);
    const map = {};
    snap.forEach((d) => {
      const data = d.data();
      const tgt = data.target || "chapter";
      if (!map[tgt]) map[tgt] = [];
      map[tgt].push({ id: d.id, ...data });
    });
    chapterCommentsMap = map;
    attachParagraphBubbles();
    renderChapterComments();
  } catch (err) {
    console.warn("Firestore load error:", err);
    const msg = (err && err.code === "permission-denied") ? t().permErr : t().netErr;
    attachParagraphBubbles();
    renderChapterComments(msg);
  }
}

async function submitComment({ target, quote, nickEl, textEl, countEl, btnEl, statusEl }) {
  const tr = t();
  const txt = textEl.value.trim();
  if (!txt) return;

  const now = Date.now();
  const lastTs = Number(localStorage.getItem(COOLDOWN_KEY) || "0");
  if (now - lastTs < COOLDOWN_MS) {
    const waitSec = Math.ceil((COOLDOWN_MS - (now - lastTs)) / 1000);
    statusEl.textContent = tr.cooldownMsg(waitSec);
    return;
  }

  const author = (nickEl.value.trim() || tr.anon).slice(0, 40);
  const cleanText = txt.slice(0, 600);
  const cleanQuote = (quote || "").slice(0, 280);
  localStorage.setItem(NICK_KEY, author);

  btnEl.disabled = true;
  btnEl.textContent = tr.sending;
  statusEl.textContent = "";

  try {
    const colRef = collection(db, "chapters", getDocKey(), "comments");
    const docRef = await addDoc(colRef, {
      target: String(target).slice(0, 20),
      author,
      text: cleanText,
      quote: cleanQuote,
      likes: 0,
      createdAt: serverTimestamp()
    });
    localStorage.setItem(COOLDOWN_KEY, String(Date.now()));
    if (!chapterCommentsMap[target]) chapterCommentsMap[target] = [];
    chapterCommentsMap[target].unshift({
      id: docRef.id,
      target,
      author,
      text: cleanText,
      quote: cleanQuote,
      likes: 0,
      createdAt: new Date()
    });
    textEl.value = "";
    countEl.textContent = "0/600";
    attachParagraphBubbles();
    renderChapterComments();
    if (target !== "chapter") renderDrawerList();
  } catch (err) {
    console.error("Firestore post error:", err);
    statusEl.textContent = (err && err.code === "permission-denied") ? tr.permErr : tr.netErr;
  } finally {
    btnEl.disabled = false;
    btnEl.textContent = tr.send;
  }
}

// Selection-to-quote pill (Medium-style)
const quotePill = document.getElementById("quote-cmt-pill");
function checkSelection() {
  if (!quotePill) return;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) {
    quotePill.style.display = "none";
    return;
  }
  const text = sel.toString().trim();
  if (text.length < 4 || text.length > 280) {
    quotePill.style.display = "none";
    return;
  }
  const node = sel.anchorNode && (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode);
  const para = node && node.closest && node.closest("#chapter-content p.commentable-p");
  if (!para) {
    quotePill.style.display = "none";
    return;
  }
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) return;
  pendingSelection = { text, para, pIndex: Number(para.dataset.pIndex || 0) };
  quotePill.textContent = t().quoteBtn;
  quotePill.style.left = Math.max(95, Math.min(window.innerWidth - 95, rect.left + rect.width / 2)) + "px";
  quotePill.style.top = Math.max(54, rect.top - 8) + "px";
  quotePill.style.display = "inline-flex";
}

function initCommentEvents() {
  document.addEventListener("mouseup", () => setTimeout(checkSelection, 20));
  document.addEventListener("touchend", () => setTimeout(checkSelection, 120));
  document.addEventListener("scroll", () => { if (quotePill && quotePill.style.display !== "none") quotePill.style.display = "none"; }, { passive: true });

  if (quotePill) {
    quotePill.addEventListener("mousedown", (e) => e.preventDefault());
    quotePill.addEventListener("click", () => {
      if (!pendingSelection) return;
      quotePill.style.display = "none";
      openDrawer(`p${pendingSelection.pIndex}`, pendingSelection.text, pendingSelection.para, true);
      try { window.getSelection().removeAllRanges(); } catch (_) {}
    });
  }

  document.getElementById("drawer-cmt-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!activeDrawer.target) return;
    submitComment({
      target: activeDrawer.target,
      quote: activeDrawer.isSentenceQuote ? activeDrawer.quoteText : "",
      nickEl: document.getElementById("drawer-cmt-nick"),
      textEl: document.getElementById("drawer-cmt-text"),
      countEl: document.getElementById("drawer-char-count"),
      btnEl: document.getElementById("drawer-cmt-submit"),
      statusEl: document.getElementById("drawer-cmt-status")
    });
  });

  document.getElementById("chap-cmt-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    submitComment({
      target: "chapter",
      quote: "",
      nickEl: document.getElementById("chap-cmt-nick"),
      textEl: document.getElementById("chap-cmt-text"),
      countEl: document.getElementById("chap-char-count"),
      btnEl: document.getElementById("chap-cmt-submit"),
      statusEl: document.getElementById("chap-cmt-status")
    });
  });

  document.getElementById("drawer-cmt-text")?.addEventListener("input", (e) => {
    document.getElementById("drawer-char-count").textContent = `${e.target.value.length}/600`;
  });
  document.getElementById("chap-cmt-text")?.addEventListener("input", (e) => {
    document.getElementById("chap-char-count").textContent = `${e.target.value.length}/600`;
  });

  document.getElementById("cmt-drawer-close")?.addEventListener("click", closeDrawer);
  document.getElementById("cmt-drawer-backdrop")?.addEventListener("click", closeDrawer);
  document.getElementById("btn-toggle-cmt")?.addEventListener("click", () => {
    inlineHidden = !inlineHidden;
    localStorage.setItem(HIDE_INLINE_KEY, inlineHidden ? "1" : "0");
    applyInlineVisibility();
  });

  window.addEventListener("tgvt:chapterLoaded", (e) => {
    loadCommentsForChapter(e.detail);
  });

  if (window.__TGVT_LAST_CHAPTER__) {
    loadCommentsForChapter(window.__TGVT_LAST_CHAPTER__);
  }
}

initCommentEvents();
