(() => {
  const selectors = [
    ".world-grid",
    ".section-heading-row",
    ".feature-card",
    ".story-title",
    ".record",
    ".character-card",
    ".character-link",
    ".spoiler-lock",
    ".spoiler-vault",
    ".final-copy",
    ".intro-grid",
    ".timeline-head",
    ".truth-grid article",
    ".timeline-item",
    ".dossier",
    ".minor-card",
    ".manual-heading",
    ".guide-step-grid article",
    ".difficulty-matrix article",
    ".tip-table article",
    ".route-grid article",
    ".next-pages > h2",
    ".next-card",
    ".feature-shot",
    ".guestbook-panel",
    ".guestbook-table-wrap",
    ".sources",
    "footer",
  ];

  const targets = [...new Set(document.querySelectorAll(selectors.join(",")))];
  targets.forEach((element) => {
    const siblings = [...element.parentElement.children].filter((item) => targets.includes(item));
    const order = Math.max(0, siblings.indexOf(element));
    element.classList.add("reveal-target");
    element.style.setProperty("--reveal-delay", `${Math.min(order % 4, 3) * 90}ms`);
  });

  document.documentElement.classList.add("reveal-ready");

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      const visible = entry.isIntersecting;
      requestAnimationFrame(() => entry.target.classList.toggle("is-visible", visible));
    });
  }, { threshold: 0.08, rootMargin: "0px 0px -4% 0px" });

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      targets.forEach((element) => observer.observe(element));
    });
  });
})();
