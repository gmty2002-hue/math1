// =========================================================
// 墨硯隨堂｜國中英語隨堂測驗平台 (app.js) - 前半段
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

const state = {
  user: null,
  role: null,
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
  takingContext: null,
  editorQuestions: [],
  selectedAttemptIds: new Set()
};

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

function openModal(id) { $(id).classList.remove("hidden"); }
function closeModal(id) { $(id).classList.add("hidden"); }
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
  state.listeners.forEach(({ r, eventType, cb }) => off(r, eventType, cb));
  state.listeners = [];
  state.realtimeInitialized = false;
  state.realtimeSeenIds.clear();
  state.realtimeModalQueue = [];
  state.activeRealtimeItem = null;
}

function registerListener(r, eventType, cb) {
  state.listeners.push({ r, eventType, cb });
}

document.querySelectorAll("[data-close-modal]").forEach((btn) => {
  btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
});

$("btn-google-login").addEventListener("click", async () => {
  try {
    showLoader("正在開啟 Google 登入…");
    await signInWithPopup(auth, provider);
  } catch (err) {
    hideLoader();
    showToast(`登入失敗：${err.message}`, "error");
  }
});

$("btn-logout").addEventListener("click", async () => {
  clearListeners();
  await signOut(auth);
  $("app-header").classList.add("hidden");
  showView("view-login");
  showToast("已安全登出");
});

onAuthStateChanged(auth, async (user) => {
  clearListeners();
  if (!user) {
    state.user = null;
    state.role = null;
    $("app-header").classList.add("hidden");
    showView("view-login");
    hideLoader();
    return;
  }
  state.user = user;
  const email = (user.email || "").toLowerCase();
  const isTeacher = email.endsWith(TEACHER_DOMAIN);
  state.role = isTeacher ? "teacher" : "student";

  $("app-header").classList.remove("hidden");
  $("header-user-name").textContent = user.displayName || (isTeacher ? "教師" : "學生");
  $("header-user-email").textContent = user.email || "";
  $("header-role-badge").textContent = isTeacher ? "教師端管理後台" : "學生端測驗空間";
  if (user.photoURL) {
    $("header-avatar").src = user.photoURL;
    $("header-avatar").classList.remove("hidden");
  } else {
    $("header-avatar").classList.add("hidden");
  }

  showLoader("正在同步帳號資料…");
  if (isTeacher) await initTeacherFlow(user);
  else await initStudentFlow(user);
  hideLoader();
});

async function initStudentFlow(user) {
  const clsSnap = await get(ref(db, "classes"));
  const clsObj = clsSnap.exists() ? clsSnap.val() : {};
  const classNames = Object.values(clsObj).map((c) => c.name).filter(Boolean);
  $("student-class-datalist").innerHTML = classNames.map((c) => `<option value="${escapeHtml(c)}"></option>`).join("");

  const snap = await get(ref(db, `students/${user.uid}`));
  if (!snap.exists()) {
    $("stu-reg-email").value = user.email || "";
    $("stu-reg-name").value = user.displayName || "";
    $("stu-reg-class").value = "";
    $("stu-reg-seat").value = "";
    showView("view-student-register");
    return;
  }
  const profile = snap.val();
  state.studentProfile = profile;
  if (profile.status !== "approved") {
    renderStudentPendingView(profile);
    showView("view-student-pending");
    return;
  }
  showView("view-student-dashboard");
  startStudentRealtimeListeners(user.uid);
}

function renderStudentPendingView(profile) {
  const isRejected = profile.status === "rejected";
  $("pending-icon").className = `status-icon ${isRejected ? "rejected" : "pending"}`;
  $("pending-icon").innerHTML = isRejected
    ? '<i class="fa-solid fa-circle-xmark"></i>'
    : '<i class="fa-regular fa-hourglass-half"></i>';
  $("pending-title").textContent = isRejected ? "註冊申請已退回" : "等待老師審核中";
  $("pending-desc").innerHTML = isRejected
    ? "老師退回了您的註冊資料，請點擊下方按鈕修改後重新送出。"
    : "您的註冊資料已送出，請靜待英語老師於後台核准。<br>核准後點擊「重新檢查審核狀態」即可開通。";
  $("pending-name").textContent = profile.name || "-";
  $("pending-class").textContent = profile.className || "-";
  $("pending-seat").textContent = profile.seatNumber || "-";
  $("pending-email").textContent = profile.email || "-";
  $("btn-edit-rejected").classList.toggle("hidden", !isRejected);
}

$("form-student-register").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = state.user;
  if (!user) return;
  const name = $("stu-reg-name").value.trim();
  const className = $("stu-reg-class").value.trim();
  const seatNumber = Number($("stu-reg-seat").value);
  if (!name || !className || !seatNumber) return showToast("請完整填寫姓名、班級與座號", "warning");

  showLoader("正在送出註冊申請…");
  const existing = state.studentProfile || {};
  const payload = {
    uid: user.uid, email: user.email || "", name, className, seatNumber,
    status: "pending", updatedAt: Date.now(), createdAt: existing.createdAt || Date.now()
  };
  await set(ref(db, `students/${user.uid}`), payload);
  state.studentProfile = payload;
  hideLoader();
  renderStudentPendingView(payload);
  showView("view-student-pending");
  showToast("註冊資料已送出，等待老師審核", "success");
});

$("btn-check-approval").addEventListener("click", async () => {
  if (!state.user) return;
  showLoader("正在檢查審核狀態…");
  await initStudentFlow(state.user);
  hideLoader();
  showToast(state.studentProfile?.status === "approved" ? "恭喜！帳號已核准開通" : "目前尚未核准，請稍後再試", "info");
});

$("btn-edit-rejected").addEventListener("click", () => {
  const p = state.studentProfile || {};
  $("stu-reg-email").value = state.user?.email || "";
  $("stu-reg-name").value = p.name || "";
  $("stu-reg-class").value = p.className || "";
  $("stu-reg-seat").value = p.seatNumber || "";
  showView("view-student-register");
});

function startStudentRealtimeListeners(uid) {
  const stuRef = ref(db, `students/${uid}`);
  const stuCb = (snap) => {
    if (!snap.exists()) return;
    state.studentProfile = snap.val();
    renderStudentProfileCard();
    renderStudentOpenExams();
  };
  onValue(stuRef, stuCb); registerListener(stuRef, "value", stuCb);

  const examsRef = ref(db, "exams");
  const examsCb = (snap) => { state.exams = snap.exists() ? snap.val() : {}; renderStudentOpenExams(); };
  onValue(examsRef, examsCb); registerListener(examsRef, "value", examsCb);

  const attRef = ref(db, `attempts/${uid}`);
  const attCb = (snap) => {
    state.attempts = snap.exists() ? snap.val() : {};
    renderStudentProfileCard();
    renderStudentHistory();
  };
  onValue(attRef, attCb); registerListener(attRef, "value", attCb);
}

function renderStudentProfileCard() {
  const p = state.studentProfile || {};
  $("stu-profile-initial").textContent = (p.name || "學").slice(0, 1);
  $("stu-profile-name").textContent = p.name || "-";
  $("stu-profile-class").textContent = p.className || "-";
  $("stu-profile-seat").textContent = p.seatNumber ? `${p.seatNumber} 號` : "-";
  const list = Object.values(state.attempts || {});
  $("stu-stat-count").textContent = list.length;
  $("stu-stat-pending").textContent = list.filter((a) => a.needsManualReview).length;
  const ratios = list.filter((a) => Number(a.maxScore) > 0).map((a) => (Number(a.score) / Number(a.maxScore)) * 100);
  $("stu-stat-avg").textContent = ratios.length ? `${(ratios.reduce((a, b) => a + b, 0) / ratios.length).toFixed(1)} 分` : "-";
}

function renderStudentOpenExams() {
  const myClass = String(state.studentProfile?.className || "").trim();
  const doneIds = new Set(Object.values(state.attempts || {}).filter((a) => a.type === "exam" && a.examId).map((a) => a.examId));
  const openExams = Object.entries(state.exams || {})
    .map(([id, ex]) => ({ id, ...ex }))
    .filter((ex) => ex.isOpen === true && (ex.targetClasses || []).includes(myClass))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  const container = $("stu-open-exams-list");
  if (!openExams.length) {
    container.innerHTML = `<div class="empty-state"><i class="fa-regular fa-folder-open"></i><p>目前沒有派發給「${escapeHtml(myClass || "您的班級")}」且開放中的考試</p></div>`;
    return;
  }
  container.innerHTML = openExams.map((ex) => {
    const qList = ex.questions || [];
    const totalPts = qList.reduce((s, q) => s + Number(q.points || 0), 0);
    return `
      <div class="card exam-card">
        <div>
          <div class="exam-card-top">
            <span class="badge badge-success"><i class="fa-solid fa-circle"></i> 開放中</span>
            <span class="badge ${doneIds.has(ex.id) ? "badge-sage" : "badge-terracotta"}">${doneIds.has(ex.id) ? "已作答" : "未作答"}</span>
          </div>
          <h4 class="exam-card-title">${escapeHtml(ex.title)}</h4>
          <p class="muted">${escapeHtml(ex.description || "請仔細作答，交卷後系統將自動批改。")}</p>
          <div class="exam-meta"><span>${qList.length} 題</span><span>總分 ${totalPts} 分</span></div>
        </div>
        <div class="exam-card-footer">
          <span class="muted">派發班級：${escapeHtml(myClass)}</span>
          <button class="btn btn-primary btn-sm" data-start-exam="${ex.id}" type="button">${doneIds.has(ex.id) ? "再次作答" : "開始作答"}</button>
        </div>
      </div>`;
  }).join("");
  container.querySelectorAll("[data-start-exam]").forEach((b) => b.addEventListener("click", () => startExamTaking(b.dataset.startExam)));
}

document.querySelectorAll("[data-stu-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.stuTab;
    document.querySelectorAll("[data-stu-tab]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    $("stu-tab-exams").classList.toggle("hidden", tab !== "exams");
    $("stu-tab-history").classList.toggle("hidden", tab !== "history");
  });
});

function renderStudentHistory() {
  const rows = Object.entries(state.attempts || {}).map(([id, att]) => ({ id, ...att })).sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
  const tbody = $("stu-history-tbody");
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="text-center muted">尚無作答紀錄</td></tr>';
    return syncHistoryButtons();
  }
  tbody.innerHTML = rows.map((att) => `
    <tr>
      <td><input type="checkbox" class="history-check" data-att-id="${att.id}" ${state.selectedAttemptIds.has(att.id) ? "checked" : ""} /></td>
      <td><strong>${escapeHtml(att.examTitle || "未命名測驗")}</strong></td>
      <td>${att.type === "retry" ? '<span class="badge badge-terracotta">錯題重測</span>' : '<span class="badge badge-sage">隨堂考</span>'}</td>
      <td>${formatTime(att.submittedAt)}</td>
      <td><strong>${Number(att.score || 0)}</strong> / ${Number(att.maxScore || 0)}</td>
      <td>${att.needsManualReview ? '<span class="badge badge-warning">待老師覆核</span>' : '<span class="badge badge-success">已完成批改</span>'}</td>
    </tr>`).join("");
  tbody.querySelectorAll(".history-check").forEach((chk) => chk.addEventListener("change", () => {
    chk.checked ? state.selectedAttemptIds.add(chk.dataset.attId) : state.selectedAttemptIds.delete(chk.dataset.attId);
    syncHistoryButtons();
  }));
  syncHistoryButtons();
}

function syncHistoryButtons() {
  const count = state.selectedAttemptIds.size;
  $("selected-history-count").textContent = count;
  $("btn-view-single-detail").disabled = count !== 1;
  $("btn-start-wrong-retry").disabled = count < 1;
}

$("btn-view-single-detail").addEventListener("click", () => {
  const att = state.attempts[Array.from(state.selectedAttemptIds)[0]];
  if (att) openAttemptDetailModal(att);
});

$("btn-start-wrong-retry").addEventListener("click", () => {
  const wrongQuestions = [];
  Array.from(state.selectedAttemptIds).forEach((attId) => {
    const att = state.attempts[attId];
    (att?.answers || []).forEach((ans, idx) => {
      if (Number(ans.earnedPoints || 0) < Number(ans.points || 0)) {
        wrongQuestions.push({
          id: `retry_${attId}_${idx}`, type: ans.type || "fill", prompt: ans.prompt,
          options: ans.options || null, correctAnswer: ans.correctAnswer, points: Number(ans.points || 5), sourceExam: att.examTitle
        });
      }
    });
  });
  if (!wrongQuestions.length) return showToast("所選考試中沒有錯題，太棒了！", "success");
  state.takingContext = { mode: "retry", examId: null, title: `錯題重測卷（共 ${wrongQuestions.length} 題）`, questions: wrongQuestions };
  renderTakingView();
});

function startExamTaking(examId) {
  const ex = state.exams[examId];
  if (!ex || !ex.isOpen) return showToast("此份考卷目前未開放作答", "warning");
  state.takingContext = { mode: "exam", examId, title: ex.title, questions: ex.questions || [] };
  renderTakingView();
}

function renderTakingView() {
  const ctx = state.takingContext;
  if (!ctx) return;
  const totalPts = ctx.questions.reduce((s, q) => s + Number(q.points || 0), 0);
  $("taking-mode-badge").textContent = ctx.mode === "retry" ? "錯題重測" : "隨堂測驗";
  $("taking-exam-title").textContent = ctx.title;
  $("taking-exam-meta").textContent = `共 ${ctx.questions.length} 題｜總分 ${totalPts} 分`;
  $("form-take-exam").innerHTML = ctx.questions.map((q, idx) => {
    const isMcq = q.type === "mcq";
    const optHtml = isMcq
      ? ["A", "B", "C", "D"].map((k) => `<label class="option-item"><input type="radio" name="q_${idx}" value="${k}" required /><span><strong>${k}.</strong> ${escapeHtml(q.options?.[k] || "")}</span></label>`).join("")
      : `<input type="text" class="input" name="q_${idx}" placeholder="請輸入英文答案（注意拼字）" required />`;
    return `<div class="question-card"><div class="question-head"><span class="question-num">第 ${idx + 1} 題（${isMcq ? "選擇題" : "填充題"}）</span><span class="badge badge-sage">${Number(q.points || 0)} 分</span></div>${q.sourceExam ? `<div class="muted">來源：${escapeHtml(q.sourceExam)}</div>` : ""}<div class="question-prompt">${escapeHtml(q.prompt)}</div><div class="options-list">${optHtml}</div></div>`;
  }).join("");
  showView("view-student-taking");
}

$("btn-exit-taking").addEventListener("click", () => { state.takingContext = null; showView("view-student-dashboard"); });

$("form-take-exam").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { takingContext: ctx, user, studentProfile: profile } = state;
  if (!ctx || !user || !profile) return;
  showLoader("正在批改並傳送考卷…");

  const attemptRef = push(ref(db, `attempts/${user.uid}`));
  const answers = [];
  const pendingReviews = [];
  let score = 0, maxScore = 0, needsManualReview = false;

  ctx.questions.forEach((q, idx) => {
    const pts = Number(q.points || 0);
    maxScore += pts;
    const isMcq = q.type === "mcq";
    const studentAnswer = isMcq
      ? (document.querySelector(`input[name="q_${idx}"]:checked`)?.value || "")
      : (document.querySelector(`input[name="q_${idx}"]`)?.value.trim() || "");

    let earnedPoints = 0, status = "wrong";
    if (isMcq) {
      if (studentAnswer.toUpperCase() === String(q.correctAnswer).trim().toUpperCase()) { earnedPoints = pts; status = "correct"; }
    } else if (normalizeAnswer(studentAnswer) === normalizeAnswer(q.correctAnswer)) {
      earnedPoints = pts; status = "correct";
    } else {
      status = "pending_review"; needsManualReview = true;
      const qRef = push(ref(db, "gradingQueue"));
      pendingReviews.push({
        ref: qRef,
        data: {
          id: qRef.key, studentUid: user.uid, studentName: profile.name, className: profile.className, seatNumber: profile.seatNumber,
          attemptId: attemptRef.key, examId: ctx.examId || "retry", examTitle: ctx.title, questionIndex: idx,
          prompt: q.prompt, correctAnswer: q.correctAnswer, studentAnswer, points: pts, status: "pending", createdAt: Date.now()
        }
      });
    }
    score += earnedPoints;
    answers.push({ questionIndex: idx, type: q.type, prompt: q.prompt, options: q.options || null, correctAnswer: q.correctAnswer, studentAnswer, points: pts, earnedPoints, status });
  });

  await set(attemptRef, {
    id: attemptRef.key, studentUid: user.uid, studentName: profile.name, className: profile.className, seatNumber: profile.seatNumber,
    examId: ctx.examId || null, examTitle: ctx.title, type: ctx.mode, answers, score, maxScore, needsManualReview, submittedAt: Date.now()
  });
  for (const item of pendingReviews) await set(item.ref, item.data);

  hideLoader();
  state.takingContext = null;
  showView("view-student-dashboard");
  showToast(`交卷完成！得分 ${score}/${maxScore}${needsManualReview ? "，含填充題已通知老師複查。" : "。"}`, "success");
});

function openAttemptDetailModal(att) {
  $("detail-exam-title").textContent = att.examTitle || "考卷詳情";
  $("detail-student-info").textContent = `${att.className || ""} ${att.seatNumber || ""}號 ${att.studentName || ""}｜${formatTime(att.submittedAt)}`;
  $("detail-score").textContent = `${Number(att.score || 0)} / ${Number(att.maxScore || 0)}`;
  $("detail-questions-list").innerHTML = (att.answers || []).map((ans, idx) => {
    const earned = Number(ans.earnedPoints || 0), pts = Number(ans.points || 0);
    const badge = ans.status === "pending_review" ? '<span class="badge badge-warning">待老師覆核</span>'
      : earned >= pts ? '<span class="badge badge-success">正確</span>'
      : earned > 0 ? '<span class="badge badge-sage">部分給分</span>' : '<span class="badge badge-terracotta">錯誤</span>';
    return `<div class="detail-q-item"><div class="question-head"><strong>第 ${idx + 1} 題（${earned} / ${pts} 分）</strong>${badge}</div><p>${escapeHtml(ans.prompt)}</p><div class="muted">作答：<strong>${escapeHtml(ans.studentAnswer || "(未作答)")}</strong>｜正解：<strong>${escapeHtml(ans.correctAnswer || "")}</strong></div></div>`;
  }).join("");
  openModal("modal-attempt-detail");
}

$("btn-export-pdf").addEventListener("click", () => {
  html2pdf().set({ margin: 10, filename: `${$("detail-exam-title").textContent || "考卷詳情"}.pdf`, html2canvas: { scale: 2 }, jsPDF: { unit: "mm", format: "a4" } }).from($("pdf-export-area")).save();
});
// =========================================================
// 墨硯隨堂｜國中英語隨堂測驗平台 (app.js) - 後半段
// =========================================================

async function initTeacherFlow(user) {
  const snap = await get(ref(db, `teachers/${user.uid}`));
  if (!snap.exists()) {
    $("tch-reg-email").value = user.email || "";
    $("tch-reg-name").value = user.displayName || "";
    $("tch-reg-school").value = "石榴國中";
    $("tch-reg-classes").value = "";
    showView("view-teacher-register");
    return;
  }
  state.teacherProfile = snap.val();
  $("tch-school-label").textContent = `${state.teacherProfile.school || "石榴國中"}・${state.teacherProfile.name || ""} 老師`;
  showView("view-teacher-dashboard");
  startTeacherRealtimeListeners();
}

$("form-teacher-register").addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = state.user;
  if (!user) return;
  const name = $("tch-reg-name").value.trim();
  const school = $("tch-reg-school").value.trim();
  const parsedClasses = Array.from(new Set($("tch-reg-classes").value.split(/[,，\s]+/).map((c) => c.trim()).filter(Boolean)));
  if (!name || !school || !parsedClasses.length) return showToast("請完整填寫姓名、服務學校與至少一個任教班級", "warning");

  showLoader("正在建立教師檔案與班級清單…");
  const profile = { uid: user.uid, email: user.email || "", name, school, classes: parsedClasses, createdAt: Date.now() };
  await set(ref(db, `teachers/${user.uid}`), profile);

  const clsSnap = await get(ref(db, "classes"));
  const existingNames = new Set(clsSnap.exists() ? Object.values(clsSnap.val()).map((c) => c.name) : []);
  for (const cname of parsedClasses) {
    if (!existingNames.has(cname)) {
      const newRef = push(ref(db, "classes"));
      await set(newRef, { id: newRef.key, name: cname, createdAt: Date.now() });
    }
  }
  state.teacherProfile = profile;
  hideLoader();
  $("tch-school-label").textContent = `${school}・${name} 老師`;
  showView("view-teacher-dashboard");
  startTeacherRealtimeListeners();
  showToast("教師設定完成，已自動建立班級清單", "success");
});

function startTeacherRealtimeListeners() {
  const bindVal = (path, onData) => {
    const r = ref(db, path);
    const cb = (snap) => onData(snap.exists() ? snap.val() : null);
    onValue(r, cb);
    registerListener(r, "value", cb);
  };

  bindVal("classes", (obj) => {
    state.classes = Object.entries(obj || {}).map(([id, v]) => ({ id, name: v.name })).sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
    renderTeacherClasses();
    refreshStatsSelectors();
  });
  bindVal("students", (obj) => { state.students = obj || {}; renderTeacherStudents(); refreshStatsSelectors(); });
  bindVal("exams", (obj) => { state.exams = obj || {}; renderTeacherExams(); refreshStatsSelectors(); });
  bindVal("attempts", (obj) => { state.attempts = obj || {}; renderStatsViews(); });
  bindVal("gradingQueue", (obj) => { state.gradingQueue = obj || {}; renderGradingQueue(); });

  const qRef = ref(db, "gradingQueue");
  const qAddCb = (snap) => {
    const item = snap.val();
    if (!item || item.status !== "pending") return;
    if (!state.realtimeInitialized) return state.realtimeSeenIds.add(item.id);
    if (!state.realtimeSeenIds.has(item.id)) {
      state.realtimeSeenIds.add(item.id);
      enqueueRealtimeGradeModal(item);
    }
  };
  onChildAdded(qRef, qAddCb);
  registerListener(qRef, "child_added", qAddCb);
  setTimeout(() => { state.realtimeInitialized = true; }, 1200);
}

document.querySelectorAll("[data-tch-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tchTab;
    document.querySelectorAll("[data-tch-tab]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    ["overview", "exams", "grading", "members"].forEach((t) => $(`tch-tab-${t}`).classList.toggle("hidden", t !== tab));
  });
});

$("form-add-class").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("input-new-class").value.trim();
  if (!name) return;
  if (state.classes.some((c) => c.name === name)) return showToast("此班級已存在", "warning");
  const newRef = push(ref(db, "classes"));
  await set(newRef, { id: newRef.key, name, createdAt: Date.now() });
  $("input-new-class").value = "";
  showToast(`已新增班級 ${name}`, "success");
});

function renderTeacherClasses() {
  $("tch-classes-chips").innerHTML = state.classes.length
    ? state.classes.map((c) => `<span class="chip">${escapeHtml(c.name)}<button class="chip-remove" data-del-class="${c.id}" type="button"><i class="fa-solid fa-xmark"></i></button></span>`).join("")
    : '<span class="muted">尚無班級，請於右上角新增。</span>';
  $("tch-classes-chips").querySelectorAll("[data-del-class]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!confirm("確定要移除此班級嗎？")) return;
    await remove(ref(db, `classes/${btn.dataset.delClass}`));
    showToast("已移除班級", "info");
  }));

  $("teacher-class-datalist").innerHTML = state.classes.map((c) => `<option value="${escapeHtml(c.name)}"></option>`).join("");
  const sel = $("members-filter-class");
  const cur = sel.value || "ALL";
  sel.innerHTML = '<option value="ALL">全部班級</option>' + state.classes.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join("");
  sel.value = cur;
}

$("members-filter-class").addEventListener("change", renderTeacherStudents);

function renderTeacherStudents() {
  const all = Object.values(state.students || {});
  const pending = all.filter((s) => s.status === "pending");
  const approved = all.filter((s) => s.status === "approved");

  const badge = $("tch-pending-stu-badge");
  badge.textContent = pending.length;
  badge.classList.toggle("hidden", pending.length === 0);

  const pBody = $("tch-pending-students-tbody");
  pBody.innerHTML = pending.length
    ? pending.map((s) => `<tr><td><strong>${escapeHtml(s.name)}</strong></td><td>${escapeHtml(s.className)}</td><td>${escapeHtml(String(s.seatNumber))}</td><td>${escapeHtml(s.email)}</td><td>${formatTime(s.updatedAt || s.createdAt)}</td><td><button class="btn btn-success btn-sm" data-approve="${s.uid}" type="button">核准</button> <button class="btn btn-danger btn-sm" data-reject="${s.uid}" type="button">退回</button></td></tr>`).join("")
    : '<tr><td colspan="6" class="text-center muted">目前沒有待審核的學生</td></tr>';

  pBody.querySelectorAll("[data-approve]").forEach((b) => b.addEventListener("click", async () => { await update(ref(db, `students/${b.dataset.approve}`), { status: "approved" }); showToast("已核准學生帳號", "success"); }));
  pBody.querySelectorAll("[data-reject]").forEach((b) => b.addEventListener("click", async () => { await update(ref(db, `students/${b.dataset.reject}`), { status: "rejected" }); showToast("已退回學生申請", "info"); }));

  const filterClass = $("members-filter-class").value;
  const filtered = approved.filter((s) => filterClass === "ALL" || s.className === filterClass)
    .sort((a, b) => String(a.className).localeCompare(String(b.className), "zh-Hant") || Number(a.seatNumber || 0) - Number(b.seatNumber || 0));

  const aBody = $("tch-approved-students-tbody");
  aBody.innerHTML = filtered.length
    ? filtered.map((s) => `<tr><td>${escapeHtml(s.className)}</td><td>${escapeHtml(String(s.seatNumber))}</td><td><strong>${escapeHtml(s.name)}</strong></td><td>${escapeHtml(s.email)}</td><td><button class="btn btn-outline btn-sm" data-edit-stu="${s.uid}" type="button"><i class="fa-solid fa-pen"></i> 修改</button></td></tr>`).join("")
    : '<tr><td colspan="5" class="text-center muted">尚無已核准學生</td></tr>';

  aBody.querySelectorAll("[data-edit-stu]").forEach((b) => b.addEventListener("click", () => {
    const s = state.students[b.dataset.editStu];
    if (!s) return;
    $("edit-stu-uid").value = s.uid; $("edit-stu-name").value = s.name || ""; $("edit-stu-class").value = s.className || ""; $("edit-stu-seat").value = s.seatNumber || "";
    openModal("modal-edit-student");
  }));
}

$("form-edit-student").addEventListener("submit", async (e) => {
  e.preventDefault();
  await update(ref(db, `students/${$("edit-stu-uid").value}`), {
    name: $("edit-stu-name").value.trim(), className: $("edit-stu-class").value.trim(), seatNumber: Number($("edit-stu-seat").value)
  });
  closeModal("modal-edit-student");
  showToast("學生資料已更新", "success");
});

function renderTeacherExams() {
  const exams = Object.entries(state.exams || {}).map(([id, ex]) => ({ id, ...ex })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const container = $("tch-exams-list");
  if (!exams.length) {
    container.innerHTML = '<div class="empty-state"><i class="fa-regular fa-clipboard"></i><p>尚未建立任何考卷，點擊右上角「建立新考卷」開始出題。</p></div>';
    return;
  }
  container.innerHTML = exams.map((ex) => {
    const qList = ex.questions || [];
    const totalPts = qList.reduce((s, q) => s + Number(q.points || 0), 0);
    return `<div class="card exam-card"><div><div class="exam-card-top"><span class="badge ${ex.isOpen ? "badge-success" : "badge-muted"}">${ex.isOpen ? "開放作答中" : "已關閉"}</span><span class="muted">${qList.length} 題｜${totalPts} 分</span></div><h4 class="exam-card-title">${escapeHtml(ex.title)}</h4><p class="muted">${escapeHtml(ex.description || "無說明")}</p><div class="chips-container">${(ex.targetClasses || []).map((c) => `<span class="chip">${escapeHtml(c)}</span>`).join("")}</div></div><div class="exam-card-footer"><button class="btn btn-outline btn-sm" data-toggle-exam="${ex.id}" type="button">${ex.isOpen ? "關閉考試" : "開放作答"}</button><div class="toolbar-actions"><button class="btn btn-outline btn-sm" data-edit-exam="${ex.id}" type="button">編輯</button><button class="btn btn-danger btn-sm" data-del-exam="${ex.id}" type="button">刪除</button></div></div></div>`;
  }).join("");

  container.querySelectorAll("[data-toggle-exam]").forEach((b) => b.addEventListener("click", async () => {
    const id = b.dataset.toggleExam;
    const next = !Boolean(state.exams[id]?.isOpen);
    await update(ref(db, `exams/${id}`), { isOpen: next });
    showToast(next ? "已開放作答" : "已關閉考試", "info");
  }));
  container.querySelectorAll("[data-edit-exam]").forEach((b) => b.addEventListener("click", () => openExamEditor(b.dataset.editExam)));
  container.querySelectorAll("[data-del-exam]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("確定要刪除此份考卷嗎？")) return;
    await remove(ref(db, `exams/${b.dataset.delExam}`));
    showToast("考卷已刪除", "info");
  }));
}

$("btn-new-exam").addEventListener("click", () => openExamEditor(null));

function openExamEditor(examId) {
  const ex = examId && state.exams[examId] ? state.exams[examId] : null;
  $("exam-editor-title").textContent = ex ? "編輯考卷" : "建立新考卷";
  $("edit-exam-id").value = ex ? examId : "";
  $("edit-exam-title").value = ex?.title || "";
  $("edit-exam-desc").value = ex?.description || "";
  const selected = new Set(ex?.targetClasses || []);
  $("edit-exam-classes-checkboxes").innerHTML = state.classes.length
    ? state.classes.map((c) => `<label class="checkbox-chip"><input type="checkbox" class="exam-target-cls" value="${escapeHtml(c.name)}" ${selected.has(c.name) ? "checked" : ""} /><span>${escapeHtml(c.name)}</span></label>`).join("")
    : '<span class="muted">請先於「人員與班級管理」新增班級</span>';
  state.editorQuestions = ex?.questions ? JSON.parse(JSON.stringify(ex.questions)) : [];
  renderEditorQuestions();
  openModal("modal-exam-editor");
}

function addEditorQuestion(type) {
  state.editorQuestions.push(
    type === "mcq"
      ? { type: "mcq", prompt: "", options: { A: "", B: "", C: "", D: "" }, correctAnswer: "A", points: 5 }
      : { type: "fill", prompt: "", correctAnswer: "", points: 5 }
  );
  renderEditorQuestions();
}
$("btn-add-mcq").addEventListener("click", () => addEditorQuestion("mcq"));
$("btn-add-fill").addEventListener("click", () => addEditorQuestion("fill"));

function renderEditorQuestions() {
  const list = state.editorQuestions;
  $("editor-q-count").textContent = list.length;
  $("editor-q-total").textContent = list.reduce((s, q) => s + Number(q.points || 0), 0);
  const c = $("editor-questions-container");
  c.innerHTML = list.map((q, idx) => {
    const isMcq = q.type === "mcq";
    const opts = q.options || { A: "", B: "", C: "", D: "" };
    return `<div class="editor-q-card"><div class="editor-q-header"><strong>第 ${idx + 1} 題（${isMcq ? "選擇題" : "填充題"}）</strong><div class="toolbar-actions"><label class="muted">配分：<input type="number" class="input input-sm q-points" data-idx="${idx}" min="1" max="100" value="${Number(q.points || 5)}" style="width:70px;" /></label><button class="btn btn-danger btn-sm" data-del-q="${idx}" type="button">刪除</button></div></div><div class="form-group"><input type="text" class="input q-prompt" data-idx="${idx}" placeholder="輸入題目內容" value="${escapeHtml(q.prompt || "")}" /></div>${
      isMcq
        ? `<div class="editor-options-grid">${["A", "B", "C", "D"].map((k) => `<input type="text" class="input q-opt" data-idx="${idx}" data-opt="${k}" placeholder="選項 ${k}" value="${escapeHtml(opts[k] || "")}" />`).join("")}</div><div class="form-group inline" style="margin-top:0.65rem;"><label>正確答案：</label><select class="input input-sm q-ans" data-idx="${idx}">${["A", "B", "C", "D"].map((k) => `<option value="${k}" ${q.correctAnswer === k ? "selected" : ""}>${k}</option>`).join("")}</select></div>`
        : `<div class="form-group inline" style="margin-top:0.65rem;"><label>系統正解：</label><input type="text" class="input input-sm q-ans" data-idx="${idx}" style="flex:1;" value="${escapeHtml(q.correctAnswer || "")}" /></div>`
    }</div>`;
  }).join("");

  c.querySelectorAll(".q-prompt").forEach((el) => el.addEventListener("input", () => { state.editorQuestions[Number(el.dataset.idx)].prompt = el.value; }));
  c.querySelectorAll(".q-points").forEach((el) => el.addEventListener("input", () => { state.editorQuestions[Number(el.dataset.idx)].points = Number(el.value || 0); $("editor-q-total").textContent = state.editorQuestions.reduce((s, q) => s + Number(q.points || 0), 0); }));
  c.querySelectorAll(".q-opt").forEach((el) => el.addEventListener("input", () => { const q = state.editorQuestions[Number(el.dataset.idx)]; q.options = q.options || {}; q.options[el.dataset.opt] = el.value; }));
  c.querySelectorAll(".q-ans").forEach((el) => el.addEventListener("change", () => { state.editorQuestions[Number(el.dataset.idx)].correctAnswer = el.value.trim(); }));
  c.querySelectorAll("[data-del-q]").forEach((b) => b.addEventListener("click", () => { state.editorQuestions.splice(Number(b.dataset.delQ), 1); renderEditorQuestions(); }));
}

$("btn-save-exam").addEventListener("click", async () => {
  const title = $("edit-exam-title").value.trim();
  const targetClasses = Array.from(document.querySelectorAll(".exam-target-cls:checked")).map((c) => c.value);
  if (!title) return showToast("請輸入考卷名稱", "warning");
  if (!targetClasses.length) return showToast("請至少勾選一個派發班級", "warning");
  if (!state.editorQuestions.length) return showToast("請至少新增一題題目", "warning");

  const existingId = $("edit-exam-id").value;
  const examRef = existingId ? ref(db, `exams/${existingId}`) : push(ref(db, "exams"));
  const old = existingId ? state.exams[existingId] : null;
  await set(examRef, {
    id: examRef.key, title, description: $("edit-exam-desc").value.trim(), targetClasses,
    questions: state.editorQuestions, isOpen: old ? Boolean(old.isOpen) : true,
    createdBy: state.user.uid, createdAt: old?.createdAt || Date.now(), updatedAt: Date.now()
  });
  closeModal("modal-exam-editor");
  showToast("考卷已儲存", "success");
});

$("btn-download-excel-template").addEventListener("click", () => {
  const ws = XLSX.utils.json_to_sheet([
    { 題型: "選擇題", 題目: "She ____ to school yesterday.", 選項A: "go", 選項B: "goes", 選項C: "went", 選項D: "going", 正確答案: "C", 配分: 5 },
    { 題型: "填充題", 題目: "They have lived here ____ 2020.", 選項A: "", 選項B: "", 選項C: "", 選項D: "", 正確答案: "since", 配分: 5 }
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "題庫範本");
  XLSX.writeFile(wb, "英文隨堂考題庫範本.xlsx");
});

$("input-import-excel").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    try {
      const wb = XLSX.read(new Uint8Array(evt.target.result), { type: "array" });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
      const imported = rows.map((r) => {
        const isMcq = String(r["題型"] || "").includes("選擇") || String(r["題型"] || "").toUpperCase() === "MCQ";
        const prompt = String(r["題目"] || "").trim();
        const ans = String(r["正確答案"] || "").trim();
        const points = Number(r["配分"] || 5);
        if (!prompt || !ans) return null;
        return isMcq
          ? { type: "mcq", prompt, options: { A: String(r["選項A"] || "").trim(), B: String(r["選項B"] || "").trim(), C: String(r["選項C"] || "").trim(), D: String(r["選項D"] || "").trim() }, correctAnswer: ans.toUpperCase(), points }
          : { type: "fill", prompt, correctAnswer: ans, points };
      }).filter(Boolean);
      state.editorQuestions.push(...imported);
      renderEditorQuestions();
      showToast(`成功匯入 ${imported.length} 題`, "success");
    } catch (err) {
      showToast(`匯入失敗：${err.message}`, "error");
    } finally {
      e.target.value = "";
    }
  };
  reader.readAsArrayBuffer(file);
});

function enqueueRealtimeGradeModal(item) {
  state.realtimeModalQueue.push(item);
  if (!state.activeRealtimeItem) popNextRealtimeGradeModal();
}

function popNextRealtimeGradeModal() {
  const next = state.realtimeModalQueue.shift();
  if (!next) { state.activeRealtimeItem = null; closeModal("modal-realtime-grade"); return; }
  state.activeRealtimeItem = next;
  $("realtime-grade-body").innerHTML = buildGradeCardHtml(next);
  bindGradeCardEvents($("realtime-grade-body"), () => { state.activeRealtimeItem = null; popNextRealtimeGradeModal(); });
  openModal("modal-realtime-grade");
}

function buildGradeCardHtml(item) {
  const resolved = item.status === "resolved";
  return `<div class="grade-item-card ${resolved ? "resolved" : ""}" data-grade-id="${item.id}"><div class="question-head"><div><strong>${escapeHtml(item.className)} ${escapeHtml(String(item.seatNumber))}號 ${escapeHtml(item.studentName)}</strong><span class="muted">｜${escapeHtml(item.examTitle)}・第 ${Number(item.questionIndex) + 1} 題（滿分 ${Number(item.points)} 分）</span></div><span class="badge ${resolved ? "badge-success" : "badge-warning"}">${resolved ? "已批改" : "待批改"}</span></div><p>${escapeHtml(item.prompt)}</p><div class="grade-compare"><div class="compare-box"><span>學生作答</span><strong>${escapeHtml(item.studentAnswer || "(未作答)")}</strong></div><div class="compare-box"><span>系統正解</span><strong>${escapeHtml(item.correctAnswer || "")}</strong></div></div><div class="grade-actions-row"><button class="btn btn-success btn-sm grade-full" type="button">給滿分 (${Number(item.points)}分)</button><input type="number" class="input input-sm partial-input" step="0.5" min="0" max="${Number(item.points)}" placeholder="部分分" /><button class="btn btn-outline btn-sm grade-partial" type="button">給部分分數</button><button class="btn btn-danger btn-sm grade-wrong" type="button">維持錯誤 (0分)</button></div></div>`;
}

function bindGradeCardEvents(container, onDone) {
  container.querySelectorAll(".grade-item-card").forEach((card) => {
    const item = state.gradingQueue[card.dataset.gradeId] || state.activeRealtimeItem;
    if (!item) return;
    card.querySelector(".grade-full").addEventListener("click", () => applyManualGrade(item, Number(item.points), onDone));
    card.querySelector(".grade-wrong").addEventListener("click", () => applyManualGrade(item, 0, onDone));
    card.querySelector(".grade-partial").addEventListener("click", () => {
      const val = Number(card.querySelector(".partial-input").value);
      if (Number.isNaN(val) || val < 0 || val > Number(item.points)) return showToast(`請輸入 0 到 ${item.points} 之間的分數`, "warning");
      applyManualGrade(item, val, onDone);
    });
  });
}

async function applyManualGrade(item, earnedPoints, onDone) {
  showLoader("正在更新成績…");
  await update(ref(db, `gradingQueue/${item.id}`), { status: "resolved", awardedPoints: earnedPoints, reviewedAt: Date.now() });
  const attRef = ref(db, `attempts/${item.studentUid}/${item.attemptId}`);
  const snap = await get(attRef);
  if (snap.exists()) {
    const att = snap.val();
    const answers = att.answers || [];
    if (answers[item.questionIndex]) {
      answers[item.questionIndex].earnedPoints = earnedPoints;
      answers[item.questionIndex].status = earnedPoints >= Number(item.points) ? "correct" : earnedPoints > 0 ? "partial" : "wrong";
    }
    const stillPending = Object.values(state.gradingQueue || {}).some((q) => q.attemptId === item.attemptId && q.id !== item.id && q.status === "pending");
    await update(attRef, { answers, score: answers.reduce((s, a) => s + Number(a.earnedPoints || 0), 0), needsManualReview: stillPending });
  }
  hideLoader();
  showToast(`已批改：${item.studentName} 該題得 ${earnedPoints} 分`, "success");
  if (typeof onDone === "function") onDone();
}

$("grading-filter-status").addEventListener("change", renderGradingQueue);

function renderGradingQueue() {
  const filter = $("grading-filter-status").value;
  const all = Object.values(state.gradingQueue || {});
  const pendingCount = all.filter((i) => i.status === "pending").length;
  const badge = $("tch-pending-grade-badge");
  badge.textContent = pendingCount;
  badge.classList.toggle("hidden", pendingCount === 0);

  const items = all.filter((i) => filter === "all" || i.status === "pending").sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const c = $("tch-grading-list");
  c.innerHTML = items.length
    ? items.map((it) => buildGradeCardHtml(it)).join("")
    : '<div class="empty-state"><i class="fa-regular fa-circle-check"></i><p>目前沒有符合條件的填充題批改紀錄</p></div>';
  bindGradeCardEvents(c);
}

$("btn-stats-mode-class").addEventListener("click", () => {
  $("btn-stats-mode-class").classList.add("active"); $("btn-stats-mode-student").classList.remove("active");
  $("stats-view-class").classList.remove("hidden"); $("stats-view-student").classList.add("hidden");
  renderStatsViews();
});
$("btn-stats-mode-student").addEventListener("click", () => {
  $("btn-stats-mode-student").classList.add("active"); $("btn-stats-mode-class").classList.remove("active");
  $("stats-view-student").classList.remove("hidden"); $("stats-view-class").classList.add("hidden");
  renderStatsViews();
});

function refreshStatsSelectors() {
  const clsSel = $("stats-class-select"); const curCls = clsSel.value;
  clsSel.innerHTML = state.classes.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join("");
  if (curCls) clsSel.value = curCls;

  const stuFilter = $("stats-student-filter-class"); const curStuCls = stuFilter.value || "ALL";
  stuFilter.innerHTML = '<option value="ALL">全部班級</option>' + state.classes.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join("");
  stuFilter.value = curStuCls;

  const examSel = $("stats-exam-select"); const curExam = examSel.value;
  examSel.innerHTML = '<option value="ALL">全部考卷</option>' + Object.entries(state.exams || {}).map(([id, ex]) => `<option value="${id}">${escapeHtml(ex.title)}</option>`).join("");
  if (curExam) examSel.value = curExam;
  refreshStudentDropdown();
}

function refreshStudentDropdown() {
  const filterCls = $("stats-student-filter-class").value;
  const approved = Object.values(state.students || {}).filter((s) => s.status === "approved" && (filterCls === "ALL" || s.className === filterCls))
    .sort((a, b) => Number(a.seatNumber || 0) - Number(b.seatNumber || 0));
  const sel = $("stats-student-select"); const cur = sel.value;
  sel.innerHTML = approved.map((s) => `<option value="${s.uid}">${escapeHtml(s.className)} ${s.seatNumber}號 ${escapeHtml(s.name)}</option>`).join("");
  if (cur && approved.some((s) => s.uid === cur)) sel.value = cur;
}

["stats-class-select", "stats-exam-select"].forEach((id) => $(id).addEventListener("change", renderStatsViews));
$("stats-student-filter-class").addEventListener("change", () => { refreshStudentDropdown(); renderStatsViews(); });
$("stats-student-select").addEventListener("change", renderStatsViews);

function renderStatsViews() {
  const clsName = $("stats-class-select").value;
  const examId = $("stats-exam-select").value;
  const classStudents = Object.values(state.students || {}).filter((s) => s.status === "approved" && s.className === clsName);
  const allAttempts = [];
  Object.values(state.attempts || {}).forEach((stuAtts) => Object.values(stuAtts || {}).forEach((att) => {
    if (att.className === clsName && (examId === "ALL" || att.examId === examId)) allAttempts.push(att);
  }));

  const scores = allAttempts.map((a) => Number(a.score || 0));
  $("kpi-class-attendance").textContent = `${classStudents.length} / ${allAttempts.length}`;
  $("kpi-class-avg").textContent = scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : "-";
  $("kpi-class-max").textContent = scores.length ? Math.max(...scores) : "-";
  $("kpi-class-min").textContent = scores.length ? Math.min(...scores) : "-";

  const cBody = $("stats-class-tbody");
  cBody.innerHTML = allAttempts.length
    ? allAttempts.sort((a, b) => Number(a.seatNumber || 0) - Number(b.seatNumber || 0)).map((att) => `<tr><td>${escapeHtml(String(att.seatNumber || "-"))}</td><td><strong>${escapeHtml(att.studentName || "-")}</strong></td><td>${escapeHtml(att.examTitle || "-")}</td><td>${formatTime(att.submittedAt)}</td><td><strong>${Number(att.score || 0)}</strong> / ${Number(att.maxScore || 0)}</td><td>${att.needsManualReview ? '<span class="badge badge-warning">待覆核</span>' : '<span class="badge badge-success">已完成</span>'}</td></tr>`).join("")
    : '<tr><td colspan="6" class="text-center muted">此條件下尚無作答紀錄</td></tr>';

  const stuUid = $("stats-student-select").value;
  const stuAtts = Object.values(state.attempts?.[stuUid] || {}).sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
  const sBody = $("stats-student-tbody");
  sBody.innerHTML = stuUid && stuAtts.length
    ? stuAtts.map((att, i) => `<tr><td><strong>${escapeHtml(att.examTitle || "-")}</strong></td><td>${att.type === "retry" ? "錯題重測" : "隨堂考"}</td><td>${formatTime(att.submittedAt)}</td><td><strong>${Number(att.score || 0)}</strong> / ${Number(att.maxScore || 0)}</td><td>${att.needsManualReview ? '<span class="badge badge-warning">待覆核</span>' : '<span class="badge badge-success">已完成</span>'}</td><td><button class="btn btn-outline btn-sm" data-view-stu-att="${i}" type="button">詳情</button></td></tr>`).join("")
    : '<tr><td colspan="6" class="text-center muted">此學生尚無作答紀錄</td></tr>';

  sBody.querySelectorAll("[data-view-stu-att]").forEach((b) => b.addEventListener("click", () => openAttemptDetailModal(stuAtts[Number(b.dataset.viewStuAtt)])));
}