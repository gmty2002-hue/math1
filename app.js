// =========================================================
// 墨硯隨堂｜國中英語隨堂測驗平台 (app.js)
// Firebase v10+ Modular SDK + Realtime Database
// =========================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getDatabase,
  ref,
  set,
  get,
  update,
  push,
  remove,
  onValue,
  onChildAdded,
  off
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

// ---------- Firebase 設定（已填入您的金鑰） ----------
const firebaseConfig = {
  apiKey: "AIzaSyACFyl0xLap6AmKv0-m-H62Ixhk59zYBvM",
  authDomain: "math-4838d.firebaseapp.com",
  databaseURL: "https://math-4838d-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "math-4838d",
  storageBucket: "math-4838d.firebasestorage.app",
  messagingSenderId: "1030456343562",
  appId: "1:1030456343562:web:94732e2b7e536abeb973f3"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);
const provider = new GoogleAuthProvider();

const TEACHER_DOMAIN = "@mail.sljh.ylc.edu.tw";

// ---------- 全域狀態 ----------
const state = {
  user: null,
  role: null, // 'teacher' | 'student'
  teacherProfile: null,
  studentProfile: null,
  classes: [],
  students: {},
  exams: {},
  attempts: {},
  gradingQueue: {},
  realtimeSeenIds: new Set(),
  realtimeInitialized: false,
  realtimeModalQueue: [],
  activeRealtimeItem: null,
  listeners: [],
  takingContext: null, // { mode: 'exam' | 'retry', examId?, title, questions }
  editorQuestions: [],
  selectedAttemptIds: new Set()
};

// ---------- DOM 快取 ----------
const $ = (id) => document.getElementById(id);

function showLoader(text = "載入中，請稍候…") {
  $("loader-text").textContent = text;
  $("global-loader").classList.remove("hidden");
}

function hideLoader() {
  $("global-loader").classList.add("hidden");
}

function showToast(message, type = "info") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  $("toast-container").appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, 3200);
}

function openModal(id) {
  $(id).classList.remove("hidden");
}

function closeModal(id) {
  $(id).classList.add("hidden");
}

function showView(viewId) {
  document.querySelectorAll(".view-section").forEach((sec) => sec.classList.add("hidden"));
  $(viewId).classList.remove("hidden");
}

function formatTime(ts) {
  if (!ts) return "-";
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeAnswer(ans = "") {
  return String(ans).trim().replace(/\s+/g, " ").toLowerCase();
}

function clearListeners() {
  state.listeners.forEach(({ r, eventType, cb }) => {
    off(r, eventType, cb);
  });
  state.listeners = [];
  state.realtimeInitialized = false;
  state.realtimeSeenIds.clear();
  state.realtimeModalQueue = [];
  state.activeRealtimeItem = null;
}

function registerListener(r, eventType, cb) {
  state.listeners.push({ r, eventType, cb });
}

// ---------- Modal 關閉事件 ----------
document.querySelectorAll("[data-close-modal]").