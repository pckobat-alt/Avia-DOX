/* ===== AviaDoX Online Sınav Modülü (window.EXAMS) ===== */
const EXAMS = (() => {
  "use strict";

  const GROUPS = ["Pilot", "Gözlemci Pilot", "Yer Ekibi"];
  const LETTERS = ["A", "B", "C", "D", "E", "F"];

  const st = {
    host: null,
    co: null,
    sub: "list",       // list | edit | take | result | results
    exams: [],
    attempts: [],
    media: {},         // mediaId -> data_url cache
    loading: false,
    loaded: false,
    err: "",
    // Editor state
    draft: null,
    saving: false,
    uploadingKey: "",
    // Runner state
    activeExam: null,
    answers: [],
    startedAt: 0,
    timerId: null,
    secLeft: 0,
    submitting: false,
    lastAttempt: null,
    // Results filter state
    resExamId: "all",
    resGroup: "all",
    resStatus: "all",
    // Image zoom & in-app confirmation modal
    zoomUrl: "",
    confirmDlg: null,
  };

  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const canAdmin = () => typeof canTraining === "function" ? canTraining() : (typeof isAdmin === "function" && isAdmin());
  const isDemo = () => typeof S !== "undefined" && !!S.demo;
  const isOnline = () => !isDemo() && typeof AVDB !== "undefined" && AVDB.isReady() && typeof S !== "undefined" && !S.offline && !S.offlineGuest && navigator.onLine;

  function normGroup(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (s === "pilot") return "Pilot";
    if (s === "co-pilot" || s === "copilot" || s.includes("gözlemci")) return "Gözlemci Pilot";
    if (s === "yer ekibi" || s === "ground") return "Yer Ekibi";
    return "";
  }

  function myGroup() {
    if (typeof myStaff === "function") {
      const ms = myStaff();
      if (ms && ms.r) {
        const g = normGroup(ms.r);
        if (g) return g;
      }
    }
    return canAdmin() ? "Yönetici" : "";
  }

  function fmtDateTR(isoOrDate) {
    const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate || Date.now());
    if (isNaN(d.getTime())) return "";
    const p = n => String(n).padStart(2, "0");
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function fmtTimer(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60), r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function clearTimer() {
    if (st.timerId) {
      clearInterval(st.timerId);
      st.timerId = null;
    }
  }

  function collectMediaIds(exam) {
    const ids = [];
    if (!exam || !Array.isArray(exam.questions)) return ids;
    for (const q of exam.questions) {
      if (q && q.imageId) ids.push(q.imageId);
      if (q && Array.isArray(q.choices)) {
        for (const ch of q.choices) {
          if (ch && ch.imageId) ids.push(ch.imageId);
        }
      }
    }
    return ids;
  }

  async function ensureMediaForExam(exam) {
    if (isDemo()) return;
    const ids = collectMediaIds(exam).filter(id => !st.media[id]);
    if (!ids.length || !isOnline()) return;
    const map = await AVDB.getExamMediaMap(S.co, ids);
    Object.assign(st.media, map);
  }

  async function loadAll(force) {
    if (isDemo()) {
      st.exams = Array.isArray(S.demoExams) ? S.demoExams : [];
      st.attempts = Array.isArray(S.demoExamAttempts) ? S.demoExamAttempts : [];
      st.err = "";
      st.loaded = true;
      st.loading = false;
      repaint();
      return;
    }
    if (!isOnline()) {
      st.err = "Online sınavlara erişmek için internet bağlantısı gerekir.";
      st.loaded = true;
      repaint();
      return;
    }
    if (st.loading && !force) return;
    st.loading = true;
    st.err = "";
    repaint();
    try {
      const [exs, atts] = await Promise.all([
        AVDB.listExams(S.co),
        AVDB.listExamAttempts(S.co, S.user.id, canAdmin()),
      ]);
      st.exams = exs || [];
      st.attempts = atts || [];
      st.loaded = true;
    } catch (e) {
      st.err = typeof errMsg === "function" ? errMsg(e) : String(e.message || e);
      st.loaded = true;
    } finally {
      st.loading = false;
      repaint();
    }
  }

  /* ---------- Editor Helpers ---------- */
  function emptyQuestion() {
    return {
      id: "q_" + Math.random().toString(36).slice(2, 8),
      text: "",
      imageId: "",
      correctIndex: -1,
      choices: [
        { text: "", imageId: "" },
        { text: "", imageId: "" },
        { text: "", imageId: "" },
        { text: "", imageId: "" },
      ],
    };
  }

  const supportsFieldSizing = () =>
    typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("field-sizing", "content");

  function autoGrow(el) {
    if (!el) return;
    if (supportsFieldSizing()) {
      el.style.height = "";
      return;
    }
    el.style.height = "auto";
    const minH = Number(el.dataset && el.dataset.minh) || 96;
    el.style.height = Math.max(minH, el.scrollHeight + 2) + "px";
  }

  function autoGrowAll() {
    if (!st.host) return;
    st.host.querySelectorAll("textarea.ex-ta").forEach(autoGrow);
  }

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    let resizeRaf = 0;
    window.addEventListener("resize", () => {
      if (st.sub !== "edit" || supportsFieldSizing()) return;
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        autoGrowAll();
      });
    });
  }

  async function openEditor(examId) {
    if (!canAdmin()) return;
    clearTimer();
    if (examId) {
      const ex = st.exams.find(x => x.id === examId);
      if (!ex) return;
      await ensureMediaForExam(ex);
      st.draft = {
        id: ex.id,
        isNew: false,
        title: ex.title || "",
        description: ex.description || "",
        pass_score: ex.pass_score != null ? Number(ex.pass_score) : 70,
        duration_min: ex.duration_min != null ? Number(ex.duration_min) : 0,
        active: ex.active !== false,
        target_groups: Array.isArray(ex.target_groups) ? [...ex.target_groups] : ["Pilot"],
        questions: (ex.questions || []).map(q => {
          const chs = (q.choices || []).map(c => ({ text: c.text || "", imageId: c.imageId || "" }));
          const rawIdx = q.correctIndex != null ? Number(q.correctIndex) : -1;
          const validIdx = Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < chs.length ? rawIdx : -1;
          return {
            id: q.id || ("q_" + Math.random().toString(36).slice(2, 8)),
            text: q.text || "",
            imageId: q.imageId || "",
            correctIndex: validIdx,
            choices: chs,
          };
        }),
      };
      if (!st.draft.questions.length) st.draft.questions.push(emptyQuestion());
    } else {
      st.draft = {
        id: AVDB.newId(),
        isNew: true,
        title: "",
        description: "",
        pass_score: 70,
        duration_min: 0,
        active: true,
        target_groups: ["Pilot"],
        questions: [emptyQuestion()],
      };
    }
    st.sub = "edit";
    repaint();
  }

  function syncDraftInputs() {
    const d = st.draft;
    if (!d || !st.host) return;
    const g = id => st.host.querySelector("#" + id);
    const ti = g("ex-title"), de = g("ex-desc"), ps = g("ex-pass"), du = g("ex-dur"), ac = g("ex-act");
    if (ti) d.title = ti.value;
    if (de) d.description = de.value;
    if (ps) d.pass_score = Math.max(0, Math.min(100, Math.round(Number(ps.value) || 0)));
    if (du) d.duration_min = Math.max(0, Math.min(240, Math.round(Number(du.value) || 0)));
    if (ac) d.active = !!ac.checked;
    const grps = [...st.host.querySelectorAll(".ex-grp-ck:checked")].map(x => x.value);
    d.target_groups = grps;
    d.questions.forEach((q, qi) => {
      const qt = g(`ex-qt-${qi}`);
      if (qt) q.text = qt.value;
      q.choices.forEach((c, ci) => {
        const ct = g(`ex-ct-${qi}-${ci}`);
        if (ct) c.text = ct.value;
      });
    });
  }

  function setCorrect(qi, ci) {
    syncDraftInputs();
    const q = st.draft && st.draft.questions[qi];
    if (!q || ci < 0 || ci >= q.choices.length) return;
    q.correctIndex = ci;
    const sx = typeof window !== "undefined" ? window.scrollX : 0;
    const sy = typeof window !== "undefined" ? window.scrollY : 0;
    repaint();
    if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
      window.scrollTo(sx, sy);
    }
  }

  function addQuestion() {
    syncDraftInputs();
    if (!st.draft) return;
    if (st.draft.questions.length >= 100) {
      if (typeof toast === "function") toast("Bir sınavda en fazla 100 soru olabilir.", true);
      return;
    }
    st.draft.questions.push(emptyQuestion());
    repaint();
  }

  function removeQuestion(qi) {
    syncDraftInputs();
    if (!st.draft || st.draft.questions.length <= 1) return;
    st.draft.questions.splice(qi, 1);
    repaint();
  }

  function addChoice(qi) {
    syncDraftInputs();
    const q = st.draft && st.draft.questions[qi];
    if (!q || q.choices.length >= 6) return;
    q.choices.push({ text: "", imageId: "" });
    repaint();
  }

  function removeChoice(qi, ci) {
    syncDraftInputs();
    const q = st.draft && st.draft.questions[qi];
    if (!q || q.choices.length <= 2) return;
    q.choices.splice(ci, 1);
    if (q.correctIndex === ci) q.correctIndex = -1;
    else if (q.correctIndex > ci) q.correctIndex -= 1;
    repaint();
  }

  async function uploadImage(qi, ci, inputEl) {
    syncDraftInputs();
    const file = inputEl && inputEl.files ? inputEl.files[0] : null;
    if (inputEl) inputEl.value = "";
    if (!file || !st.draft) return;
    if (!isDemo() && !isOnline()) {
      if (typeof toast === "function") toast("Görsel yüklemek için internet bağlantısı gerekir.", true);
      return;
    }
    const key = ci == null ? `q-${qi}` : `c-${qi}-${ci}`;
    st.uploadingKey = key;
    repaint();
    try {
      let res;
      if (isDemo()) {
        const mimeLower = String(file.type || "").toLowerCase();
        if (!(mimeLower === "image/jpeg" || mimeLower === "image/jpg" || /\.jpe?g$/i.test(String(file.name || "")))) {
          throw new Error("Sınav görselleri yalnızca JPG (.jpg / .jpeg) formatında olabilir.");
        }
        const dataUrl = typeof AVDB !== "undefined" && AVDB.compressImageToDataUrl
          ? await AVDB.compressImageToDataUrl(file, 1200, 0.78, 450000)
          : await new Promise((resolve, reject) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result || "")); fr.onerror = reject; fr.readAsDataURL(file); });
        res = { id: "demo_img_" + Date.now().toString(36), data_url: dataUrl };
      } else {
        res = await AVDB.uploadExamJpg(S.co, st.draft.id, S.user.id, file);
      }
      st.media[res.id] = res.data_url;
      if (ci == null) st.draft.questions[qi].imageId = res.id;
      else st.draft.questions[qi].choices[ci].imageId = res.id;
      if (typeof toast === "function") toast("JPG görseli eklendi ✔");
    } catch (e) {
      if (typeof toast === "function") toast(typeof errMsg === "function" ? errMsg(e) : String(e.message || e), true);
    } finally {
      st.uploadingKey = "";
      repaint();
    }
  }

  function removeImage(qi, ci) {
    syncDraftInputs();
    const q = st.draft && st.draft.questions[qi];
    if (!q) return;
    if (ci == null) q.imageId = "";
    else if (q.choices[ci]) q.choices[ci].imageId = "";
    repaint();
  }

  async function saveDraft() {
    if (!canAdmin() || !st.draft || st.saving) return;
    syncDraftInputs();
    const d = st.draft;
    if (!d.title.trim()) {
      if (typeof toast === "function") toast("Sınav adını girin.", true);
      return;
    }
    if (!d.target_groups.length) {
      if (typeof toast === "function") toast("En az bir personel grubu (Pilot / Gözlemci Pilot / Yer Ekibi) seçin.", true);
      return;
    }
    if (!d.questions.length) {
      if (typeof toast === "function") toast("En az bir soru ekleyin.", true);
      return;
    }
    for (let i = 0; i < d.questions.length; i++) {
      const q = d.questions[i];
      if (!q.text.trim() && !q.imageId) {
        if (typeof toast === "function") toast(`Soru ${i + 1}: metin veya JPG görseli ekleyin.`, true);
        return;
      }
      if (!q.choices || q.choices.length < 2) {
        if (typeof toast === "function") toast(`Soru ${i + 1}: en az 2 şık olmalıdır.`, true);
        return;
      }
      for (let j = 0; j < q.choices.length; j++) {
        if (!q.choices[j].text.trim() && !q.choices[j].imageId) {
          if (typeof toast === "function") toast(`Soru ${i + 1}, ${LETTERS[j]} şıkkı boş olamaz (metin veya JPG ekleyin).`, true);
          return;
        }
      }
      if (!Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex >= q.choices.length) {
        if (typeof toast === "function") toast(`Soru ${i + 1}: lütfen doğru cevabı (A, B, C...) seçin.`, true);
        const qCard = st.host && st.host.querySelector(`#ex-qcard-${i}`);
        if (qCard && typeof qCard.scrollIntoView === "function") {
          qCard.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        return;
      }
    }
    if (!isDemo() && !isOnline()) {
      if (typeof toast === "function") toast("Sınav kaydetmek için internet bağlantısı gerekir.", true);
      return;
    }
    st.saving = true;
    repaint();
    try {
      const payload = {
        id: d.id,
        company_id: S.co,
        title: d.title.trim(),
        description: d.description.trim(),
        pass_score: d.pass_score,
        duration_min: d.duration_min,
        target_groups: d.target_groups,
        active: d.active,
        questions: d.questions.map(q => ({
          id: q.id,
          text: q.text.trim(),
          imageId: q.imageId || "",
          correctIndex: Number(q.correctIndex) || 0,
          choices: q.choices.map(c => ({ text: c.text.trim(), imageId: c.imageId || "" })),
        })),
        created_by: S.user.id,
        created_at: new Date().toISOString(),
      };
      if (isDemo()) {
        if (!Array.isArray(S.demoExams)) S.demoExams = [];
        const idx = S.demoExams.findIndex(x => x.id === payload.id);
        if (idx >= 0) S.demoExams[idx] = payload;
        else S.demoExams.unshift(payload);
        st.exams = S.demoExams;
        st.draft = null;
        st.sub = "list";
        if (typeof toast === "function") toast("Demo sınavı kaydedildi (veritabanına yazılmaz) ✔");
      } else {
        await AVDB.saveExam(payload, d.isNew);
        st.draft = null;
        st.sub = "list";
        await loadAll(true);
        if (typeof toast === "function") toast("Online sınav kaydedildi ✔");
      }
    } catch (e) {
      if (typeof toast === "function") toast(typeof errMsg === "function" ? errMsg(e) : String(e.message || e), true);
    } finally {
      st.saving = false;
      repaint();
    }
  }

  async function toggleExamActive(examId) {
    if (!canAdmin() || (!isDemo() && !isOnline())) return;
    const ex = st.exams.find(x => x.id === examId);
    if (!ex) return;
    try {
      if (!isDemo()) await AVDB.saveExam({ ...ex, active: !ex.active }, false);
      ex.active = !ex.active;
      repaint();
      if (typeof toast === "function") toast(ex.active ? "Sınav yayına alındı ✔" : "Sınav pasife alındı");
    } catch (e) {
      if (typeof toast === "function") toast(typeof errMsg === "function" ? errMsg(e) : String(e.message || e), true);
    }
  }

  function askConfirm(opts) {
    st.confirmDlg = {
      title: (opts && opts.title) || "Onay",
      message: (opts && opts.message) || "",
      confirmLabel: (opts && opts.confirmLabel) || "Onayla",
      cancelLabel: (opts && opts.cancelLabel) || "Vazgeç",
      danger: !!(opts && opts.danger),
      onConfirm: opts && opts.onConfirm,
    };
    repaint();
  }

  function closeConfirm() {
    if (!st.confirmDlg) return;
    st.confirmDlg = null;
    repaint();
  }

  async function acceptConfirm() {
    const dlg = st.confirmDlg;
    st.confirmDlg = null;
    repaint();
    if (dlg && typeof dlg.onConfirm === "function") {
      await dlg.onConfirm();
    }
  }

  async function removeExam(examId) {
    if (!canAdmin() || (!isDemo() && !isOnline())) return;
    const ex = st.exams.find(x => x.id === examId);
    if (!ex) return;
    askConfirm({
      title: "Sınavı Sil",
      message: `"${ex.title}" sınavı silinsin mi? (Tamamlanmış sonuç kayıtları korunur.)`,
      confirmLabel: "Evet, Sil",
      cancelLabel: "Vazgeç",
      danger: true,
      onConfirm: async () => {
        try {
          if (!isDemo()) await AVDB.deleteExam(examId);
          st.exams = st.exams.filter(x => x.id !== examId);
          if (isDemo()) S.demoExams = st.exams;
          repaint();
          if (typeof toast === "function") toast("Sınav silindi");
        } catch (e) {
          if (typeof toast === "function") toast(typeof errMsg === "function" ? errMsg(e) : String(e.message || e), true);
        }
      },
    });
  }

  async function removeAttempt(attemptId) {
    if (!isAdmin() || (!isDemo() && !isOnline())) return;
    askConfirm({
      title: "Sonuç Kaydını Sil",
      message: "Bu sınav sonuç kaydı kalıcı olarak silinsin mi?",
      confirmLabel: "Evet, Sil",
      cancelLabel: "Vazgeç",
      danger: true,
      onConfirm: async () => {
        try {
          if (!isDemo()) await AVDB.deleteExamAttempt(attemptId);
          st.attempts = st.attempts.filter(x => x.id !== attemptId);
          if (isDemo()) S.demoExamAttempts = st.attempts;
          repaint();
          if (typeof toast === "function") toast("Sonuç kaydı silindi");
        } catch (e) {
          if (typeof toast === "function") toast(typeof errMsg === "function" ? errMsg(e) : String(e.message || e), true);
        }
      },
    });
  }

  /* ---------- Exam Runner (Employee / Preview) ---------- */
  async function startExam(examId) {
    const ex = st.exams.find(x => x.id === examId);
    if (!ex || !Array.isArray(ex.questions) || !ex.questions.length) return;
    clearTimer();
    st.confirmDlg = null;
    st.loading = true;
    repaint();
    try {
      await ensureMediaForExam(ex);
    } finally {
      st.loading = false;
    }
    st.activeExam = ex;
    st.answers = new Array(ex.questions.length).fill(-1);
    st.startedAt = Date.now();
    st.secLeft = (Number(ex.duration_min) || 0) * 60;
    st.sub = "take";
    if (st.secLeft > 0) {
      st.timerId = setInterval(() => {
        st.secLeft = Math.max(0, st.secLeft - 1);
        const el = st.host && st.host.querySelector("#ex-clock");
        if (el) el.textContent = "⏱ " + fmtTimer(st.secLeft);
        if (st.secLeft <= 0) {
          clearTimer();
          submitExam(true);
        }
      }, 1000);
    }
    repaint();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function pickAnswer(qi, ci) {
    if (st.sub !== "take" || !st.activeExam) return;
    st.answers[qi] = ci;
    repaint();
  }

  function cancelExam() {
    if (st.submitting) return;
    askConfirm({
      title: "Sınavdan Çık",
      message: "Sınavdan çıkmak istediğinize emin misiniz? Cevaplarınız kaydedilmeyecek.",
      confirmLabel: "Sınavdan Çık",
      cancelLabel: "Sınava Devam Et",
      danger: true,
      onConfirm: () => {
        clearTimer();
        st.activeExam = null;
        st.answers = [];
        st.sub = "list";
        repaint();
      },
    });
  }

  async function doSubmitExam() {
    const ex = st.activeExam;
    if (!ex || st.submitting) return;
    if (!isDemo() && !isOnline()) {
      if (typeof toast === "function") toast("Sınavı göndermek için internet bağlantısı gerekir.", true);
      return;
    }
    clearTimer();
    st.submitting = true;
    repaint();
    try {
      const total = ex.questions.length;
      let correct = 0;
      ex.questions.forEach((q, i) => {
        if (st.answers[i] === Number(q.correctIndex)) correct++;
      });
      const score = Math.round((correct / total) * 100);
      const passScore = Number(ex.pass_score) || 70;
      const passed = score >= passScore;
      const staffName = (S.profile && S.profile.full_name) || (S.user && S.user.email) || "Personel";
      const grp = myGroup() || "Yer Ekibi";
      const attemptPayload = {
        company_id: S.co,
        exam_id: ex.id,
        exam_title: ex.title,
        user_id: S.user.id,
        staff_name: staffName,
        staff_group: grp,
        answers: st.answers.map(x => Number(x)),
        correct_count: correct,
        total_questions: total,
        score,
        pass_score: passScore,
        passed,
        submitted_at: new Date().toISOString(),
      };
      let saved;
      if (isDemo()) {
        saved = { id: "demo_att_" + Date.now().toString(36), ...attemptPayload };
        if (!Array.isArray(S.demoExamAttempts)) S.demoExamAttempts = [];
        S.demoExamAttempts.unshift(saved);
        st.attempts = S.demoExamAttempts;
      } else {
        saved = await AVDB.submitExamAttempt(attemptPayload);
        st.attempts.unshift(saved);
      }
      st.lastAttempt = saved;
      st.activeExam = null;
      st.sub = "result";
      if (typeof toast === "function") toast(passed ? `Tebrikler! ${score} puan ile GEÇTİNİZ ✔` : `Sınav tamamlandı: ${score} puan (KALDI)`);
    } catch (e) {
      if (typeof toast === "function") toast(typeof errMsg === "function" ? errMsg(e) : String(e.message || e), true);
    } finally {
      st.submitting = false;
      repaint();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  async function submitExam(autoTimeout) {
    const ex = st.activeExam;
    if (!ex || st.submitting) return;
    if (autoTimeout) {
      await doSubmitExam();
      return;
    }
    const unanswered = st.answers.filter(a => a < 0).length;
    askConfirm({
      title: "Sınavı Bitir ve Gönder",
      message: unanswered > 0
        ? `${unanswered} soru boş bırakıldı. Yine de sınavı bitirip cevaplarınızı göndermek istiyor musunuz?`
        : "Sınavı bitirip cevaplarınızı göndermek istiyor musunuz?",
      confirmLabel: "Evet, Bitir ve Gönder",
      cancelLabel: "Kontrol Et",
      danger: false,
      onConfirm: doSubmitExam,
    });
  }

  /* ---------- Excel (.xlsx) Export (Top-Right Download Date + Wet-Ink Signature Column) ---------- */
  function filteredAttempts() {
    return (st.attempts || []).filter(a => {
      if (st.resExamId !== "all" && a.exam_id !== st.resExamId) return false;
      if (st.resGroup !== "all" && a.staff_group !== st.resGroup) return false;
      if (st.resStatus === "pass" && !a.passed) return false;
      if (st.resStatus === "fail" && a.passed) return false;
      return true;
    });
  }

  function buildExcelWorkbook(rows, examMeta) {
    if (typeof window === "undefined" || !window.XLSX) {
      throw new Error("Excel modülü (XLSX) yüklenemedi.");
    }
    const XLSX = window.XLSX;
    const now = new Date();
    const dlDateStr = fmtDateTR(now);
    const companyName = (typeof S !== "undefined" && S.company && S.company.name) || "AviaDoX";
    const examTitle = examMeta ? examMeta.title : "Tüm Online Sınavlar";
    const passInfo = examMeta ? `Geçme Notu: ${examMeta.pass_score}` : "Geçme Notu: Sınava Göre";
    const groupInfo = examMeta && Array.isArray(examMeta.target_groups) ? `Hedef Gruplar: ${examMeta.target_groups.join(", ")}` : "";

    const aoa = [
      // Satır 1: Şirket adı (sol) + SAĞ ÜST KÖŞE (G1): İndirme Tarihi
      [companyName + " — Online Sınav Sonuç Listesi", "", "", "", "", "", `İndirme Tarihi: ${dlDateStr}`],
      // Satır 2: Sınav bilgileri
      [`Sınav: ${examTitle}`, "", "", passInfo, "", groupInfo, `Toplam Katılımcı: ${rows.length}`],
      // Satır 3: Boşluk
      ["", "", "", "", "", "", ""],
      // Satır 4: Tablo başlıkları
      ["Sıra", "Girdiği Tarih", "Ad Soyad", "Personel Grubu", "Puan", "Geçme Notu / Durum", "İmza"],
    ];

    rows.forEach((a, idx) => {
      const statusText = `${a.pass_score} · ${a.passed ? "GEÇTİ" : "KALDI"}`;
      aoa.push([
        idx + 1,
        fmtDateTR(a.submitted_at),
        a.staff_name || "",
        a.staff_group || "",
        `${a.score} / 100 (${a.correct_count}/${a.total_questions})`,
        statusText,
        "", // Islak imza alanı
      ]);
    });

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [
      { wch: 7 },   // Sıra
      { wch: 19 },  // Girdiği Tarih
      { wch: 28 },  // Ad Soyad
      { wch: 18 },  // Personel Grubu
      { wch: 18 },  // Puan
      { wch: 22 },  // Geçme Notu / Durum
      { wch: 26 },  // İmza (ıslak imza için geniş)
    ];
    ws["!rows"] = [
      { hpt: 24 },
      { hpt: 20 },
      { hpt: 10 },
      { hpt: 24 },
      ...rows.map(() => ({ hpt: 30 })), // Islak imza atmaya uygun yüksek satırlar
    ];
    ws["!merges"] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 5 } }, // A1:F1 başlık, G1 sağ üst köşe İndirme Tarihi!
      { s: { r: 1, c: 0 }, e: { r: 1, c: 2 } }, // A2:C2 sınav adı
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Sinav Sonuclari");
    return wb;
  }

  async function exportExcel() {
    if (!canAdmin()) return;
    const rows = filteredAttempts();
    if (!rows.length) {
      if (typeof toast === "function") toast("İndirilecek sınav sonucu bulunamadı.", true);
      return;
    }
    try {
      const examMeta = st.resExamId !== "all" ? st.exams.find(x => x.id === st.resExamId) : null;
      const wb = buildExcelWorkbook(rows, examMeta);
      const now = new Date();
      const p = n => String(n).padStart(2, "0");
      const dateTag = `${p(now.getDate())}_${p(now.getMonth() + 1)}_${now.getFullYear()}`;
      const safeTitle = String(examMeta ? examMeta.title : "Tum_Sinavlar")
        .replace(/[Çç]/g, "C").replace(/[Ğğ]/g, "G").replace(/[İı]/g, "I")
        .replace(/[Öö]/g, "O").replace(/[Şş]/g, "S").replace(/[Üü]/g, "U")
        .replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "Sinav";
      const fileName = `AviaDoX_Sinav_${safeTitle}_${dateTag}.xlsx`;

      const C = window.Capacitor;
      const isNative = !!(C && C.isNativePlatform && C.isNativePlatform());
      if (isNative) {
        const Fs = (C.Plugins && C.Plugins.Filesystem) || (C.registerPlugin && C.registerPlugin("Filesystem"));
        const Sh = (C.Plugins && C.Plugins.Share) || (C.registerPlugin && C.registerPlugin("Share"));
        if (Fs && Sh) {
          const b64 = window.XLSX.write(wb, { bookType: "xlsx", type: "base64" });
          const r = await Fs.writeFile({ path: fileName, data: b64, directory: "CACHE" });
          await Sh.share({ title: fileName, text: "AviaDoX Online Sınav Sonuç Listesi", url: r.uri, dialogTitle: "Excel Raporunu Kaydet / Paylaş" });
          return;
        }
      }

      const arr = window.XLSX.write(wb, { bookType: "xlsx", type: "array" });
      const blob = new Blob([arr], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      if (typeof toast === "function") toast("Excel indirildi: " + fileName);
    } catch (e) {
      if (typeof toast === "function") toast("Excel oluşturulamadı: " + (e.message || e), true);
    }
  }

  /* ---------- Views ---------- */
  function zoomModalHtml() {
    if (!st.zoomUrl) return "";
    return `<div class="ex-zoom" onclick="EXAMS.closeZoom()"><img src="${esc(st.zoomUrl)}" alt="Sınav görseli"><button type="button" class="sec ex-zoom-x" onclick="EXAMS.closeZoom()">✕ Kapat</button></div>`;
  }

  function confirmModalHtml() {
    const d = st.confirmDlg;
    if (!d) return "";
    return `<div class="ex-modal-bd" onclick="EXAMS.closeConfirm()">
      <div class="card ex-modal" onclick="event.stopPropagation()" role="dialog" aria-modal="true">
        <b style="font-size:17px">${esc(d.title)}</b>
        <p class="mu" style="margin:8px 0 14px;line-height:1.45">${esc(d.message)}</p>
        <div class="ex-modal-acts">
          <button type="button" class="sec" onclick="EXAMS.closeConfirm()">${esc(d.cancelLabel)}</button>
          <button type="button" class="${d.danger ? "ex-danger-btn" : ""}" onclick="EXAMS.acceptConfirm()">${esc(d.confirmLabel)}</button>
        </div>
      </div>
    </div>`;
  }

  function viewHeader() {
    const adm = canAdmin();
    const tabs = adm
      ? `<div class="ex-tabs">
          <button class="${st.sub === "list" ? "" : "sec"}" onclick="EXAMS.go('list')">📝 Sınavlar</button>
          <button class="${st.sub === "results" ? "" : "sec"}" onclick="EXAMS.go('results')">📊 Sonuçlar &amp; Excel (${st.attempts.length})</button>
          <button class="sec" onclick="EXAMS.openEditor()" style="margin-left:auto">➕ Yeni Sınav</button>
        </div>`
      : `<div class="ex-tabs">
          <button class="${st.sub === "list" ? "" : "sec"}" onclick="EXAMS.go('list')">📝 Aktif Sınavlarım</button>
          <button class="${st.sub === "results" ? "" : "sec"}" onclick="EXAMS.go('results')">📋 Sonuçlarım (${st.attempts.length})</button>
        </div>`;
    return tabs;
  }

  function listView() {
    const adm = canAdmin();
    const grp = myGroup();
    const visibleExams = adm
      ? st.exams
      : st.exams.filter(e => e.active !== false && grp && Array.isArray(e.target_groups) && e.target_groups.includes(grp));

    const myLatestByExam = {};
    (st.attempts || []).forEach(a => {
      if (a.user_id === (S.user && S.user.id) && !myLatestByExam[a.exam_id]) {
        myLatestByExam[a.exam_id] = a;
      }
    });

    let infoHtml = "";
    if (!adm && !grp) {
      infoHtml = `<div class="card" style="border-color:var(--wa)"><b>Personel grubunuz henüz atanmamış</b><div class="mu" style="margin-top:4px">Size atanan sınavları görebilmek için yöneticinizin hesabınızı Personel (Pilot / Gözlemci Pilot / Yer Ekibi) kaydınıza bağlaması gerekir.</div></div>`;
    } else if (!adm) {
      infoHtml = `<div class="mu" style="margin:0 0 10px">Personel grubunuz: <b>${esc(grp)}</b> · Yalnızca grubunuza atanan aktif sınavlar listelenir.</div>`;
    }

    const cards = visibleExams.map(ex => {
      const qCount = Array.isArray(ex.questions) ? ex.questions.length : 0;
      const perQ = qCount ? (100 / qCount).toFixed(1).replace(/\.0$/, "") : "0";
      const groups = (ex.target_groups || []).join(" · ");
      const mine = myLatestByExam[ex.id];
      const attCount = st.attempts.filter(a => a.exam_id === ex.id).length;
      const eid = esc(ex.id);
      return `<div class="card ex-card">
        <div class="row" style="align-items:flex-start;gap:8px">
          <div style="flex:1;min-width:0">
            <b style="font-size:16px">${esc(ex.title)}</b>
            ${ex.description ? `<div class="mu" style="margin-top:3px">${esc(ex.description)}</div>` : ""}
          </div>
          <span class="badge ${ex.active !== false ? "ok" : "wa"}">${ex.active !== false ? "Aktif" : "Pasif"}</span>
        </div>
        <div class="ex-meta mu">
          <span>📋 ${qCount} soru (soru başı ${perQ} puan)</span>
          <span>🎯 Geçme notu: <b>${ex.pass_score}</b></span>
          <span>${ex.duration_min ? `⏱ ${ex.duration_min} dk` : "⏱ Süresiz"}</span>
        </div>
        <div class="ex-meta mu" style="margin-top:4px">👥 Hedef: <b>${esc(groups)}</b>${adm ? ` · Katılım: <b>${attCount}</b>` : ""}</div>
        ${mine ? `<div class="ex-mine-bar"><span>Son sonucun (${esc(fmtDateTR(mine.submitted_at))}): <b>${mine.score} puan</b> (${mine.correct_count}/${mine.total_questions})</span><span class="badge ${mine.passed ? "ok" : "er"}">${mine.passed ? "GEÇTİ" : "KALDI"}</span></div>` : ""}
        <div class="ex-acts">
          ${ex.active !== false || adm ? `<button style="width:auto;margin:0;flex:1" onclick="EXAMS.startExam('${eid}')">${adm ? "▶ Önizle / Çöz" : (mine ? "↻ Tekrar Çöz" : "▶ Sınava Başla")}</button>` : ""}
          ${adm ? `<button class="sec" style="width:auto;margin:0" onclick="EXAMS.openEditor('${eid}')">✏️ Düzenle</button>
                   <button class="sec" style="width:auto;margin:0" onclick="EXAMS.viewResultsFor('${eid}')">📊 Sonuçlar (${attCount})</button>
                   <button class="sec" style="width:auto;margin:0" onclick="EXAMS.toggleExamActive('${eid}')">${ex.active !== false ? "⏸ Pasife Al" : "▶ Aktifleştir"}</button>
                   <button class="x" style="width:auto;margin:0" onclick="EXAMS.removeExam('${eid}')">🗑 Sil</button>` : ""}
        </div>
      </div>`;
    }).join("");

    return `${viewHeader()}${infoHtml}${cards || `<div class="card mu">${adm ? "Henüz online sınav oluşturulmadı. Yukarıdaki '➕ Yeni Sınav' düğmesiyle ilk sınavınızı hazırlayabilirsiniz." : "Şu an grubunuz için aktif bir sınav bulunmuyor."}</div>`}`;
  }

  function editView() {
    const d = st.draft;
    if (!d) return listView();
    const qCount = d.questions.length || 1;
    const perQ = (100 / qCount).toFixed(1).replace(/\.0$/, "");
    const missingCor = d.questions.filter(q => !Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex >= q.choices.length).length;

    const qCards = d.questions.map((q, qi) => {
      const qImg = q.imageId && st.media[q.imageId] ? st.media[q.imageId] : "";
      const qUp = st.uploadingKey === `q-${qi}`;
      const hasCor = Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex < q.choices.length;
      const corLetter = hasCor ? LETTERS[q.correctIndex] : "";

      const chRows = q.choices.map((c, ci) => {
        const cImg = c.imageId && st.media[c.imageId] ? st.media[c.imageId] : "";
        const cUp = st.uploadingKey === `c-${qi}-${ci}`;
        const isCor = hasCor && q.correctIndex === ci;
        return `<div class="ex-ch-edit ${isCor ? "is-cor" : ""}">
          <div class="ex-ch-row">
            <button type="button" class="ex-ch-let ${isCor ? "is-cor" : ""}" onclick="EXAMS.setCorrect(${qi},${ci})" aria-pressed="${isCor}" title="${LETTERS[ci]} şıkkını doğru cevap yap">${LETTERS[ci]}</button>
            <textarea id="ex-ct-${qi}-${ci}" class="ex-ta ex-ch-ta" rows="1" data-minh="44" oninput="EXAMS.autoGrow(this)" placeholder="${LETTERS[ci]} şıkkı metni (veya JPG ekleyin)">${esc(c.text)}</textarea>
            <div class="ex-ch-tools">
              <button type="button" class="ex-cor-btn ${isCor ? "is-cor" : ""}" onclick="EXAMS.setCorrect(${qi},${ci})" aria-pressed="${isCor}">${isCor ? "✓ Doğru Cevap" : "Doğru Yap"}</button>
              <label class="ex-img-btn" title="Şık için JPG görseli ekle">
                ${cUp ? "…" : "🖼️ JPG"}
                <input type="file" accept=".jpg,.jpeg,image/jpeg" hidden onchange="EXAMS.uploadImage(${qi},${ci},this)">
              </label>
              ${q.choices.length > 2 ? `<button type="button" class="ex-del-ch" onclick="EXAMS.removeChoice(${qi},${ci})" title="Şıkkı sil" aria-label="${LETTERS[ci]} şıkkını sil">✕</button>` : ""}
            </div>
          </div>
          ${cImg ? `<div class="ex-thumb-wrap"><img src="${esc(cImg)}" class="ex-thumb" onclick="EXAMS.openZoom('${esc(cImg)}')" alt="Şık görseli"><button type="button" class="x" style="width:auto;margin:0;padding:6px 10px;font-size:12px" onclick="EXAMS.removeImage(${qi},${ci})">Görseli kaldır</button></div>` : ""}
        </div>`;
      }).join("");

      const keyBtns = q.choices.map((_, ci) => {
        const isCor = hasCor && q.correctIndex === ci;
        return `<button type="button" class="ex-key-btn ${isCor ? "is-cor" : ""}" onclick="EXAMS.setCorrect(${qi},${ci})" aria-pressed="${isCor}">${isCor ? "✓ " : ""}${LETTERS[ci]}</button>`;
      }).join("");

      return `<div id="ex-qcard-${qi}" class="card ex-q-card ${hasCor ? "has-cor" : "no-cor"}">
        <div class="ex-q-head">
          <div class="ex-q-title">
            <b>Soru ${qi + 1}</b>
            <span class="mu">${perQ} puan</span>
          </div>
          <div class="ex-q-head-r">
            <span class="ex-q-status ${hasCor ? "ok-st" : "wa-st"}">${hasCor ? `✓ Doğru Cevap: ${corLetter}` : "⚠ Doğru şık seçilmedi"}</span>
            ${d.questions.length > 1 ? `<button type="button" class="x ex-q-del" onclick="EXAMS.removeQuestion(${qi})">🗑 Soruyu Sil</button>` : ""}
          </div>
        </div>
        <label class="ex-lbl" for="ex-qt-${qi}">Soru Metni</label>
        <textarea id="ex-qt-${qi}" class="ex-ta ex-ta-q" rows="4" data-minh="112" oninput="EXAMS.autoGrow(this)" placeholder="Soru metnini buraya yazın...">${esc(q.text)}</textarea>
        <div class="ex-img-bar">
          <label class="ex-img-btn">${qUp ? "Yükleniyor…" : "🖼️ Soruya JPG Görsel Ekle"}<input type="file" accept=".jpg,.jpeg,image/jpeg" hidden onchange="EXAMS.uploadImage(${qi},null,this)"></label>
          ${qImg ? `<button type="button" class="x" style="width:auto;margin:0;padding:6px 10px;font-size:12px" onclick="EXAMS.removeImage(${qi},null)">Görseli kaldır</button>` : `<span class="mu" style="font-size:12px">İsteğe bağlı · yalnızca JPG</span>`}
        </div>
        ${qImg ? `<div class="ex-q-img-wrap"><img src="${esc(qImg)}" class="ex-q-img" onclick="EXAMS.openZoom('${esc(qImg)}')" alt="Soru görseli"></div>` : ""}
        <div class="ex-lbl" style="margin-top:4px">Şıklar <span class="mu" style="font-weight:400">(Doğru şıkkı ilgili düğmeden veya alttaki anahtardan seçin)</span></div>
        <div class="ex-ch-list">${chRows}</div>
        <div class="ex-key-bar">
          <div class="ex-key-pick">
            <span class="ex-key-lbl">Doğru Cevap Anahtarı:</span>
            <div class="ex-key-btns">${keyBtns}</div>
          </div>
          ${q.choices.length < 6 ? `<button type="button" class="sec ex-add-ch" onclick="EXAMS.addChoice(${qi})">➕ Şık Ekle</button>` : ""}
        </div>
      </div>`;
    }).join("");

    return `<div class="ex-tabs">
      <button type="button" class="sec" onclick="EXAMS.go('list')">‹ Sınav Listesine Dön</button>
    </div>
    <div class="card ex-ed-meta">
      <div class="ex-q-head" style="margin-bottom:6px">
        <b style="font-size:18px">${d.isNew ? "➕ Yeni Online Sınav Oluştur" : "✏️ Sınavı Düzenle"}</b>
        <span class="mu" style="font-size:13px">${qCount} soru × ${perQ} puan = 100 puan</span>
      </div>
      <div class="mu" style="margin:0 0 12px">Sorular 100 üzerinden eşit ağırlıkla puanlanır.${missingCor ? ` <b style="color:var(--wa)">${missingCor} soruda doğru şık henüz seçilmedi.</b>` : ""}</div>
      <label class="ex-lbl" for="ex-title">Sınav Adı</label>
      <input id="ex-title" value="${esc(d.title)}" placeholder="Örn. 2026 Bahar Acil Durum ve Emniyet Sınavı">
      <label class="ex-lbl" for="ex-desc">Açıklama (isteğe bağlı)</label>
      <textarea id="ex-desc" class="ex-ta ex-ta-desc" rows="3" data-minh="84" oninput="EXAMS.autoGrow(this)" placeholder="Sınava girecek personel için kısa yönerge...">${esc(d.description)}</textarea>
      <div class="ex-ed-grid">
        <div>
          <label class="ex-lbl" for="ex-pass">Geçme Notu (0–100)</label>
          <input id="ex-pass" type="number" min="0" max="100" inputmode="numeric" value="${d.pass_score}">
        </div>
        <div>
          <label class="ex-lbl" for="ex-dur">Süre (dk, 0 = süresiz)</label>
          <input id="ex-dur" type="number" min="0" max="240" inputmode="numeric" value="${d.duration_min}">
        </div>
      </div>
      <div class="ex-lbl" style="margin-top:4px">Bu sınava hangi personel grupları girebilir?</div>
      <div class="ex-grp-box">
        ${GROUPS.map(g => `<label class="ex-grp-item"><input type="checkbox" class="ex-grp-ck" value="${esc(g)}" ${d.target_groups.includes(g) ? "checked" : ""}><span>${esc(g)}</span></label>`).join("")}
      </div>
      <label class="ex-act-row">
        <input id="ex-act" type="checkbox" ${d.active ? "checked" : ""}>
        <span><b>Aktif</b> — seçili personel gruplarına hemen görünsün</span>
      </label>
    </div>
    ${qCards}
    <div class="ex-ed-foot">
      <button type="button" class="sec" onclick="EXAMS.addQuestion()">➕ Soru Ekle</button>
      <button type="button" onclick="EXAMS.saveDraft()" ${st.saving ? "disabled" : ""}>${st.saving ? "Kaydediliyor…" : "💾 Sınavı Kaydet"}</button>
    </div>`;
  }

  function takeView() {
    const ex = st.activeExam;
    if (!ex) return listView();
    const total = ex.questions.length;
    const answered = st.answers.filter(a => a >= 0).length;
    const perQ = (100 / total).toFixed(1).replace(/\.0$/, "");

    const qBlocks = ex.questions.map((q, qi) => {
      const qImg = q.imageId && st.media[q.imageId] ? st.media[q.imageId] : "";
      const sel = st.answers[qi];
      return `<div class="card ex-run-q">
        <div class="row" style="margin-bottom:6px">
          <b>Soru ${qi + 1} / ${total}</b>
          <span class="mu" style="font-size:12px">${perQ} puan</span>
        </div>
        ${q.text ? `<div class="ex-q-text">${esc(q.text)}</div>` : ""}
        ${qImg ? `<div style="margin:8px 0"><img src="${esc(qImg)}" class="ex-q-img" onclick="EXAMS.openZoom('${esc(qImg)}')" alt="Soru görseli"><div class="mu" style="font-size:11px">Büyütmek için görsele dokunun</div></div>` : ""}
        <div class="ex-opts">
          ${(q.choices || []).map((c, ci) => {
            const cImg = c.imageId && st.media[c.imageId] ? st.media[c.imageId] : "";
            const isSel = sel === ci;
            return `<button type="button" class="ex-opt ${isSel ? "sel" : ""}" onclick="EXAMS.pickAnswer(${qi},${ci})">
              <span class="ex-opt-let">${LETTERS[ci]}</span>
              <span class="ex-opt-body">
                ${c.text ? `<span>${esc(c.text)}</span>` : ""}
                ${cImg ? `<img src="${esc(cImg)}" class="ex-opt-img" onclick="event.stopPropagation();EXAMS.openZoom('${esc(cImg)}')" alt="Şık görseli">` : ""}
              </span>
            </button>`;
          }).join("")}
        </div>
      </div>`;
    }).join("");

    return `<div class="card ex-run-head">
      <div class="row" style="align-items:center">
        <div>
          <b style="font-size:16px">${esc(ex.title)}</b>
          <div class="mu">Geçme notu: <b>${ex.pass_score}</b> · İşaretlenen: <b>${answered}/${total}</b></div>
        </div>
        ${ex.duration_min ? `<span id="ex-clock" class="badge wa" style="font-size:14px">⏱ ${fmtTimer(st.secLeft)}</span>` : ""}
      </div>
    </div>
    ${qBlocks}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:14px 0 28px">
      <button type="button" class="sec" style="width:auto" onclick="EXAMS.cancelExam()" ${st.submitting ? "disabled" : ""}>Vazgeç</button>
      <button type="button" style="flex:1" onclick="EXAMS.submitExam(false)" ${st.submitting ? "disabled" : ""}>${st.submitting ? "Gönderiliyor…" : `✅ Sınavı Bitir ve Gönder (${answered}/${total})`}</button>
    </div>`;
  }

  function resultView() {
    const a = st.lastAttempt;
    if (!a) return listView();
    return `<div class="card ex-res-hero ${a.passed ? "pass" : "fail"}">
      <div style="font-size:42px;margin-bottom:6px">${a.passed ? "🎉" : "📋"}</div>
      <div style="font-size:24px;font-weight:800">${a.passed ? "GEÇTİ" : "KALDI"}</div>
      <div style="font-size:36px;font-weight:900;margin:6px 0">${a.score} <span style="font-size:16px;font-weight:500">/ 100</span></div>
      <div class="mu">${esc(a.exam_title)}</div>
      <div class="grid" style="margin-top:14px;text-align:center">
        <div class="card" style="margin:0;padding:10px"><b>${a.correct_count} / ${a.total_questions}</b><div class="mu">Doğru Cevap</div></div>
        <div class="card" style="margin:0;padding:10px"><b>${a.pass_score}</b><div class="mu">Geçme Notu</div></div>
      </div>
      <div class="mu" style="margin-top:12px">${esc(a.staff_name)} (${esc(a.staff_group)}) · ${esc(fmtDateTR(a.submitted_at))}</div>
      <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
        <button style="flex:1" onclick="EXAMS.go('list')">Sınav Listesine Dön</button>
        <button class="sec" style="flex:1" onclick="EXAMS.go('results')">Tüm Sonuçlarım</button>
      </div>
    </div>`;
  }

  function resultsView() {
    const adm = canAdmin();
    const rows = filteredAttempts();
    const passN = rows.filter(a => a.passed).length;
    const failN = rows.length - passN;
    const rate = rows.length ? Math.round((passN / rows.length) * 100) : 0;

    const filterHtml = adm ? `<div class="card">
      <div class="row" style="margin-bottom:8px;flex-wrap:wrap;gap:8px">
        <b>📊 Sınav Sonuçları ve Excel Raporu</b>
        <button style="width:auto;margin:0;padding:9px 14px" onclick="EXAMS.exportExcel()" ${rows.length ? "" : "disabled"}>📥 Excel İndir (.xlsx)</button>
      </div>
      <div class="grid" style="gap:8px">
        <select onchange="EXAMS.setFilter('resExamId',this.value)">
          <option value="all" ${st.resExamId === "all" ? "selected" : ""}>Tüm Sınavlar</option>
          ${st.exams.map(e => `<option value="${esc(e.id)}" ${st.resExamId === e.id ? "selected" : ""}>${esc(e.title)}</option>`).join("")}
        </select>
        <select onchange="EXAMS.setFilter('resGroup',this.value)">
          <option value="all" ${st.resGroup === "all" ? "selected" : ""}>Tüm Gruplar</option>
          ${GROUPS.map(g => `<option value="${esc(g)}" ${st.resGroup === g ? "selected" : ""}>${esc(g)}</option>`).join("")}
          <option value="Yönetici" ${st.resGroup === "Yönetici" ? "selected" : ""}>Yönetici</option>
        </select>
      </div>
      <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">
        <button class="${st.resStatus === "all" ? "" : "sec"}" style="width:auto;margin:0;padding:6px 12px;font-size:13px" onclick="EXAMS.setFilter('resStatus','all')">Tümü (${rows.length})</button>
        <button class="${st.resStatus === "pass" ? "" : "sec"}" style="width:auto;margin:0;padding:6px 12px;font-size:13px" onclick="EXAMS.setFilter('resStatus','pass')">✅ Geçti</button>
        <button class="${st.resStatus === "fail" ? "" : "sec"}" style="width:auto;margin:0;padding:6px 12px;font-size:13px" onclick="EXAMS.setFilter('resStatus','fail')">❌ Kaldı</button>
      </div>
      <div class="mu" style="margin-top:8px;font-size:12px">Excel dosyasında sağ üst köşede <b>İndirme Tarihi</b>; listede <b>Girdiği Tarih, Ad Soyad, Grup, Puan, Geçme Notu / Durum</b> ve ıslak imza için <b>İmza</b> alanı yer alır.</div>
    </div>` : "";

    const statsHtml = rows.length ? `<div class="grid" style="margin-bottom:12px">
      <div class="card stat"><b>${rows.length}</b><span class="mu">Katılım</span></div>
      <div class="card stat"><b style="color:var(--ok)">${passN}</b><span class="mu">Geçti (%${rate})</span></div>
      <div class="card stat"><b style="color:var(--er)">${failN}</b><span class="mu">Kaldı</span></div>
    </div>` : "";

    const listHtml = rows.length
      ? (adm
        ? `<div class="card" style="overflow-x:auto;padding:8px">
            <table class="gt ex-table">
              <tr><th>Tarih</th><th>Ad Soyad</th><th>Grup</th><th>Sınav</th><th>Puan</th><th>Durum</th>${typeof isAdmin === "function" && isAdmin() ? "<th></th>" : ""}</tr>
              ${rows.map(a => `<tr>
                <td style="white-space:nowrap">${esc(fmtDateTR(a.submitted_at))}</td>
                <td style="text-align:left"><b>${esc(a.staff_name)}</b></td>
                <td style="white-space:nowrap">${esc(a.staff_group)}</td>
                <td style="text-align:left">${esc(a.exam_title)}</td>
                <td style="white-space:nowrap"><b>${a.score}</b> <span class="mu">(${a.correct_count}/${a.total_questions})</span></td>
                <td><span class="badge ${a.passed ? "ok" : "er"}">${a.passed ? "GEÇTİ" : "KALDI"}</span><div class="mu" style="font-size:11px">Baraj: ${a.pass_score}</div></td>
                ${typeof isAdmin === "function" && isAdmin() ? `<td><button class="sec" style="width:auto;margin:0;padding:4px 8px;font-size:12px" onclick="EXAMS.removeAttempt('${esc(a.id)}')">🗑</button></td>` : ""}
              </tr>`).join("")}
            </table>
          </div>`
        : rows.map(a => `<div class="card">
            <div class="row"><b>${esc(a.exam_title)}</b><span class="badge ${a.passed ? "ok" : "er"}">${a.passed ? "GEÇTİ" : "KALDI"}</span></div>
            <div style="margin-top:6px">Puan: <b>${a.score} / 100</b> (${a.correct_count}/${a.total_questions} doğru) · Geçme notu: ${a.pass_score}</div>
            <div class="mu" style="margin-top:4px">Girdiği tarih: ${esc(fmtDateTR(a.submitted_at))}</div>
          </div>`).join(""))
      : `<div class="card mu">Henüz tamamlanmış sınav kaydı bulunmuyor.</div>`;

    return `${viewHeader()}${filterHtml}${statsHtml}${listHtml}`;
  }

  function repaint() {
    if (!st.host || !st.host.isConnected) return;
    if (st.loading && !st.loaded) {
      st.host.innerHTML = '<p class="ld">Online sınavlar yükleniyor…</p>';
      return;
    }
    let body = "";
    if (st.err) body += `<div class="card" style="border-color:var(--er);color:var(--er)">${esc(st.err)}</div>`;
    if (st.sub === "edit") body += editView();
    else if (st.sub === "take") body += takeView();
    else if (st.sub === "result") body += resultView();
    else if (st.sub === "results") body += resultsView();
    else body += listView();
    st.host.innerHTML = `<div class="ex-wrap">${body}${zoomModalHtml()}${confirmModalHtml()}</div>`;
    if (st.sub === "edit") autoGrowAll();
  }

  function mount(hostEl) {
    st.host = hostEl;
    if (!hostEl) return;
    if (st.co !== (typeof S !== "undefined" ? S.co : null)) {
      clearTimer();
      st.co = typeof S !== "undefined" ? S.co : null;
      st.exams = [];
      st.attempts = [];
      st.media = {};
      st.loaded = false;
      st.sub = "list";
      st.draft = null;
      st.activeExam = null;
      st.confirmDlg = null;
    }
    repaint();
    loadAll(true);
  }

  return {
    GROUPS,
    mount,
    go(sub) { clearTimer(); st.confirmDlg = null; st.sub = sub; st.activeExam = null; repaint(); },
    openEditor,
    setCorrect,
    autoGrow,
    addQuestion,
    removeQuestion,
    addChoice,
    removeChoice,
    uploadImage,
    removeImage,
    saveDraft,
    toggleExamActive,
    removeExam,
    removeAttempt,
    startExam,
    pickAnswer,
    cancelExam,
    submitExam,
    closeConfirm,
    acceptConfirm,
    viewResultsFor(examId) { st.resExamId = examId; st.sub = "results"; repaint(); },
    setFilter(k, v) { st[k] = v; repaint(); },
    exportExcel,
    openZoom(url) { st.zoomUrl = url; repaint(); },
    closeZoom() { st.zoomUrl = ""; repaint(); },
    _buildExcelWorkbook: buildExcelWorkbook,
    _state: st,
  };
})();
