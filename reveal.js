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
    ".admin-login-panel",
    ".admin-dashboard-head",
    ".admin-records",
    ".password-change-form",
    ".warning-box",
    ".ending",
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

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    targets.forEach((element) => element.classList.add("is-visible"));
    return;
  }

  const pending = new Map();
  let animationFrame = 0;
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      pending.set(entry.target, entry.isIntersecting);
    });
    if (animationFrame) return;
    animationFrame = requestAnimationFrame(() => {
      pending.forEach((visible, target) => target.classList.toggle("is-visible", visible));
      pending.clear();
      animationFrame = 0;
    });
  }, { threshold: 0.06, rootMargin: "-3% 0px -3% 0px" });

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      targets.forEach((element) => observer.observe(element));
    });
  });
})();
