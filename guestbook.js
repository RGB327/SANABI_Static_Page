(() => {
  const form = document.querySelector("#guestbook-form");
  const nameInput = document.querySelector("#guestbook-name");
  const messageInput = document.querySelector("#guestbook-message");
  const status = document.querySelector("#guestbook-status");
  const body = document.querySelector("#guestbook-body");
  const refreshButton = document.querySelector("#guestbook-refresh");
  const submitButton = form?.querySelector("button[type='submit']");
  const editDialog = document.querySelector("#guestbook-edit-dialog");
  const editForm = document.querySelector("#guestbook-edit-form");
  const editId = document.querySelector("#guestbook-edit-id");
  const editName = document.querySelector("#guestbook-edit-name");
  const editMessage = document.querySelector("#guestbook-edit-message");
  const editStatus = document.querySelector("#guestbook-edit-status");
  const editCancel = document.querySelector("#guestbook-edit-cancel");

  const setStatus = (message, isError = false) => {
    status.textContent = message;
    status.classList.toggle("is-error", isError);
  };

  const formatTime = (value) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "시간 정보 없음";
    return new Intl.DateTimeFormat("ko-KR", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(date);
  };

  const renderEntries = (entries) => {
    body.replaceChildren();
    if (!entries.length) {
      const row = document.createElement("tr");
      row.className = "guestbook-empty";
      const cell = document.createElement("td");
      cell.colSpan = 4;
      cell.textContent = "아직 남겨진 기록이 없습니다. 첫 메시지를 남겨주세요.";
      row.append(cell);
      body.append(row);
      return;
    }

    entries.forEach((entry) => {
      const row = document.createElement("tr");
      const author = document.createElement("td");
      const message = document.createElement("td");
      const time = document.createElement("td");
      const actions = document.createElement("td");
      author.textContent = entry.name;
      message.textContent = entry.message;
      time.textContent = formatTime(entry.time);
      if (entry.editedAt) {
        const edited = document.createElement("small");
        edited.textContent = "수정됨";
        time.append(document.createElement("br"), edited);
      }
      if (entry.canEdit) {
        actions.className = "guestbook-row-actions";
        const editButton = document.createElement("button");
        const deleteButton = document.createElement("button");
        editButton.type = "button";
        deleteButton.type = "button";
        editButton.textContent = "수정";
        deleteButton.textContent = "삭제";
        editButton.addEventListener("click", () => {
          editId.value = entry.id;
          editName.value = entry.name;
          editMessage.value = entry.message;
          editStatus.textContent = "";
          editDialog.showModal();
        });
        deleteButton.addEventListener("click", async () => {
          if (!window.confirm("이 방명록 글을 삭제할까요?")) return;
          deleteButton.disabled = true;
          try {
            const response = await fetch(`/api/guestbook/${encodeURIComponent(entry.id)}`, { method: "DELETE" });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "글을 삭제하지 못했습니다.");
            setStatus("방명록 글을 삭제했습니다.");
            await loadEntries();
          } catch (error) {
            setStatus(error.message || "글을 삭제하지 못했습니다.", true);
          } finally {
            deleteButton.disabled = false;
          }
        });
        actions.append(editButton, deleteButton);
      } else {
        actions.className = "guestbook-no-actions";
        actions.textContent = "—";
      }
      row.append(author, message, time, actions);
      body.append(row);
    });
  };

  const loadEntries = async () => {
    if (location.protocol === "file:") {
      setStatus("방명록은 OPEN_LOCAL.bat 또는 SHARE_ON_WIFI.bat로 실행해야 사용할 수 있습니다.", true);
      renderEntries([]);
      return;
    }
    refreshButton.disabled = true;
    try {
      const response = await fetch("/api/guestbook", { cache: "no-store" });
      if (!response.ok) throw new Error("방명록을 불러오지 못했습니다.");
      renderEntries(await response.json());
    } catch (error) {
      setStatus(error.message || "방명록을 불러오지 못했습니다.", true);
      renderEntries([]);
    } finally {
      refreshButton.disabled = false;
    }
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    const message = messageInput.value.trim();
    if (!name || !message) {
      setStatus("이름과 메시지를 모두 입력해주세요.", true);
      return;
    }

    submitButton.disabled = true;
    setStatus("기록을 전송하는 중입니다.");
    try {
      const response = await fetch("/api/guestbook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, message }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "메시지를 저장하지 못했습니다.");
      form.reset();
      setStatus("메시지가 방명록에 기록되었습니다.");
      await loadEntries();
    } catch (error) {
      setStatus(error.message || "메시지를 저장하지 못했습니다.", true);
    } finally {
      submitButton.disabled = false;
    }
  });

  editForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = editName.value.trim();
    const message = editMessage.value.trim();
    const editSubmit = editForm.querySelector("button[type='submit']");
    editSubmit.disabled = true;
    editStatus.textContent = "수정 내용을 저장하는 중입니다.";
    try {
      const response = await fetch(`/api/guestbook/${encodeURIComponent(editId.value)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, message }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "글을 수정하지 못했습니다.");
      editDialog.close();
      setStatus("방명록 글을 수정했습니다.");
      await loadEntries();
    } catch (error) {
      editStatus.textContent = error.message || "글을 수정하지 못했습니다.";
    } finally {
      editSubmit.disabled = false;
    }
  });

  editCancel.addEventListener("click", () => editDialog.close());

  refreshButton.addEventListener("click", loadEntries);
  loadEntries();
})();
