(() => {
  const loginPanel = document.querySelector("#admin-login-panel");
  const dashboard = document.querySelector("#admin-dashboard");
  const loginForm = document.querySelector("#admin-login-form");
  const passwordForm = document.querySelector("#admin-password-form");
  const loginStatus = document.querySelector("#admin-login-status");
  const passwordStatus = document.querySelector("#admin-password-status");
  const tableBody = document.querySelector("#admin-guestbook-body");
  const visitBody = document.querySelector("#admin-visit-body");
  const refreshButton = document.querySelector("#admin-refresh");
  const visitRefreshButton = document.querySelector("#admin-visit-refresh");
  const logoutButton = document.querySelector("#admin-logout");

  const request = async (url, options = {}) => {
    const response = await fetch(url, { ...options, cache: "no-store" });
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(result.error || "요청을 처리하지 못했습니다.");
      error.status = response.status;
      throw error;
    }
    return result;
  };

  const setStatus = (element, message, isError = false) => {
    element.textContent = message;
    element.classList.toggle("is-error", isError);
  };

  const formatTime = (value) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "시간 정보 없음";
    return new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(date);
  };

  const showLogin = (message = "") => {
    loginPanel.hidden = false;
    dashboard.hidden = true;
    loginForm.reset();
    setStatus(loginStatus, message);
  };

  const showDashboard = () => {
    loginPanel.hidden = true;
    dashboard.hidden = false;
  };

  const renderEntries = (entries) => {
    tableBody.replaceChildren();
    if (!entries.length) {
      const row = document.createElement("tr");
      row.className = "guestbook-empty";
      const cell = document.createElement("td");
      cell.colSpan = 3;
      cell.textContent = "아직 남겨진 방명록 기록이 없습니다.";
      row.append(cell);
      tableBody.append(row);
      return;
    }
    entries.forEach((entry) => {
      const row = document.createElement("tr");
      const author = document.createElement("td");
      const message = document.createElement("td");
      const time = document.createElement("td");
      author.textContent = `${entry.name} (${entry.ip})`;
      message.textContent = entry.message;
      time.textContent = formatTime(entry.time);
      row.append(author, message, time);
      tableBody.append(row);
    });
  };

  const pageLabels = {
    "/index.html": "메인",
    "/story.html": "스토리",
    "/characters.html": "등장인물",
    "/guide.html": "가이드",
    "/dlc.html": "DLC",
    "/guestbook.html": "방명록",
    "/archive.html": "기밀기록",
    "/admin.html": "관리자",
  };

  const renderVisits = (entries) => {
    visitBody.replaceChildren();
    if (!entries.length) {
      const row = document.createElement("tr");
      row.className = "guestbook-empty";
      const cell = document.createElement("td");
      cell.colSpan = 5;
      cell.textContent = "아직 저장된 사이트 접속 기록이 없습니다.";
      row.append(cell);
      visitBody.append(row);
      return;
    }
    entries.forEach((entry) => {
      const row = document.createElement("tr");
      const ip = document.createElement("td");
      const device = document.createElement("td");
      const page = document.createElement("td");
      const count = document.createElement("td");
      const time = document.createElement("td");
      ip.textContent = entry.ip;
      device.textContent = entry.device || "정보 없음";
      page.textContent = pageLabels[entry.path] || entry.path;
      count.textContent = `${entry.count || 1}회`;
      time.textContent = formatTime(entry.time);
      row.append(ip, device, page, count, time);
      visitBody.append(row);
    });
  };

  const loadPrivateEntries = async () => {
    refreshButton.disabled = true;
    visitRefreshButton.disabled = true;
    try {
      const [guestbookEntries, visitEntries] = await Promise.all([request("/api/admin/guestbook"), request("/api/admin/visits")]);
      renderEntries(guestbookEntries);
      renderVisits(visitEntries);
    } catch (error) {
      if (error.status === 401) showLogin("관리자 세션이 만료되었습니다.");
      else setStatus(passwordStatus, error.message, true);
    } finally {
      refreshButton.disabled = false;
      visitRefreshButton.disabled = false;
    }
  };

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submitButton = loginForm.querySelector("button[type='submit']");
    submitButton.disabled = true;
    setStatus(loginStatus, "인증하는 중입니다.");
    try {
      await request("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: loginForm.password.value }) });
      showDashboard();
      await loadPrivateEntries();
    } catch (error) {
      setStatus(loginStatus, error.message, true);
    } finally {
      submitButton.disabled = false;
    }
  });

  passwordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const currentPassword = passwordForm.currentPassword.value;
    const newPassword = passwordForm.newPassword.value;
    const confirmPassword = passwordForm.confirmPassword.value;
    if (newPassword !== confirmPassword) {
      setStatus(passwordStatus, "새 비밀번호 확인이 일치하지 않습니다.", true);
      return;
    }
    const submitButton = passwordForm.querySelector("button[type='submit']");
    submitButton.disabled = true;
    try {
      await request("/api/admin/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword, newPassword }) });
      passwordForm.reset();
      showLogin("비밀번호가 변경되었습니다. 새 비밀번호로 다시 로그인해주세요.");
    } catch (error) {
      if (error.status === 401 && error.message.includes("로그인")) showLogin("관리자 세션이 만료되었습니다.");
      else setStatus(passwordStatus, error.message, true);
    } finally {
      submitButton.disabled = false;
    }
  });

  refreshButton.addEventListener("click", loadPrivateEntries);
  visitRefreshButton.addEventListener("click", loadPrivateEntries);
  logoutButton.addEventListener("click", async () => {
    try { await request("/api/admin/logout", { method: "POST" }); } catch {}
    showLogin("로그아웃되었습니다.");
  });

  if (location.protocol === "file:") {
    showLogin("관리자 모드는 OPEN_LOCAL.bat 또는 SHARE_ON_WIFI.bat로 실행해야 사용할 수 있습니다.");
    return;
  }
  request("/api/admin/session").then(() => { showDashboard(); loadPrivateEntries(); }).catch(() => showLogin());
})();
