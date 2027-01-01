"use strict";

(() => {
  window.AgyOverlay = window.AgyOverlay || {};

  const ICON_CLOSE = `<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l6 6M9 3L3 9"/></svg>`;
  const ICON_CHECK = `<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.8 7.4L5.8 10.4L11.4 3.8"/></svg>`;
  const ICON_JUMP = `<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5L8.5 3.5M4.5 3.5h4v4"/></svg>`;

  function statusSummaryText(bubble) {
    if (bubble.status === "completed") return "任务已完成，点击检看结果";
    if (bubble.status === "waiting_approval") return "等待你的审批或回复...";
    if (bubble.status === "error") return "执行遇到错误，请查看详情";
    if (bubble.activeTool) return `正在调用 ${bubble.activeTool}...`;
    return "正在思考与处理中...";
  }

  window.AgyOverlay.createBubbleStackController = function createBubbleStackController({
    stageEl,
    bubbleStackEl,
    onDismiss,
    onFocus,
    onCompletedCue
  }) {
    let isExpanded = false;
    let collapseTimer = null;
    let lastBubbles = [];
    let lastConfig = null;
    const cards = new Map();
    let pending = false;
    let feedbackTimer;
    const feedback = document.createElement("div");
    feedback.id = "jump-feedback";
    feedback.setAttribute("role", "status");
    stageEl.appendChild(feedback);

    async function jump(card) {
      if (pending) return;
      pending = true;
      clearTimeout(feedbackTimer);
      feedback.textContent = "正在定位会话…";
      try {
        const result = await onFocus(card.bubble);
        if (result?.direct && result.focused) feedback.textContent = "";
        else if (result?.focused) feedback.textContent = "已切到应用，未确认目标会话";
        else if (result?.reason === "stale-bubble") feedback.textContent = "项目已更新，请点击最新气泡";
        else feedback.textContent = "未能切换，请确认目标窗口已打开";
      } catch {
        feedback.textContent = "跳转失败，请重试";
      } finally {
        pending = false;
        feedbackTimer = setTimeout(() => { feedback.textContent = ""; }, 3000);
      }
    }

    function createCard() {
      const card = document.createElement("div");
      card.innerHTML = `
        <button class="btn-dismiss" title="关闭气泡">${ICON_CLOSE}</button>
        <div class="bubble-content">
          <div class="bubble-header">
            <span class="status-dot"></span><span class="project-name"></span>
            <span class="meta-pill"></span><span class="stack-count-badge"></span>
          </div>
          <div class="bubble-body"></div>
        </div>
        <div class="bubble-right">
          <button class="btn-jump" title="定位此会话"><span>直达</span>${ICON_JUMP}</button>
          <div class="done-check" title="项目已完成，点击检看">${ICON_CHECK}</div>
        </div>`;
      card.addEventListener("click", ev => {
        if (ev.target.closest(".btn-dismiss")) onDismiss(card.bubble.conversationId);
        else jump(card);
      });
      return card;
    }

    function render(bubbles, config) {
      lastBubbles = bubbles || [];
      lastConfig = config;

      if (config?.bubble) {
        stageEl.style.setProperty("--bubble-max-width", `${config.bubble.maxWidthPx || 280}px`);
        stageEl.style.setProperty("--bubble-max-lines", String(config.bubble.maxLines || 2));
      }

      const ids = new Set(lastBubbles.map(b => b.conversationId));
      for (const [id, card] of cards) {
        if (ids.has(id)) continue;
        card.remove();
        cards.delete(id);
      }
      if (lastBubbles.length === 0) {
        bubbleStackEl.classList.add("empty");
        bubbleStackEl.classList.remove("expanded");
        bubbleStackEl.classList.add("collapsed");
        isExpanded = false;
        return;
      }

      bubbleStackEl.classList.remove("empty");
      bubbleStackEl.classList.toggle("expanded", isExpanded && lastBubbles.length > 1);
      bubbleStackEl.classList.toggle("collapsed", !(isExpanded && lastBubbles.length > 1));

      const maxLayers = config?.bubble?.maxCollapsedLayers || 3;
      const privacyMode = Boolean(config?.bubble?.privacyMode);

      // Keep button identity between pointerdown and click, even under rapid hook updates.
      lastBubbles.forEach((b, idx) => {
        let card = cards.get(b.conversationId);
        if (!card) {
          card = createCard();
          cards.set(b.conversationId, card);
        }
        if (b.status === "completed" && card.bubble?.status !== "completed") onCompletedCue("done");
        card.bubble = b;
        card.className = `bubble-card status-${b.status}`;
        card.dataset.conversationId = b.conversationId;
        card.dataset.stackIdx = String(Math.min(idx, maxLayers - 1));
        card.dataset.hiddenLayer = String(idx >= maxLayers);
        const title = card.querySelector(".project-name");
        title.title = title.textContent = b.projectName || "Antigravity";
        const pill = card.querySelector(".meta-pill");
        pill.hidden = !b.subagentCount;
        pill.textContent = `${b.subagentCount || 0} agents`;
        const badge = card.querySelector(".stack-count-badge");
        badge.hidden = isExpanded || idx !== 0 || lastBubbles.length < 2;
        badge.textContent = `+${lastBubbles.length - 1}`;
        const body = card.querySelector(".bubble-body");
        body.classList.toggle("privacy-redacted", privacyMode);
        body.textContent = (!privacyMode && b.latestResponse) || statusSummaryText(b);
        card.querySelector(".done-check").hidden = b.status !== "completed";
        const at = bubbleStackEl.children[idx];
        if (at !== card) bubbleStackEl.insertBefore(card, at || null);
      });
    }

    bubbleStackEl.addEventListener("mouseenter", () => {
      if (collapseTimer) {
        clearTimeout(collapseTimer);
        collapseTimer = null;
      }
      if (lastBubbles.length > 1 && !isExpanded) {
        isExpanded = true;
        render(lastBubbles, lastConfig);
      }
    });

    bubbleStackEl.addEventListener("mouseleave", () => {
      if (!isExpanded) return;
      collapseTimer = setTimeout(() => {
        isExpanded = false;
        render(lastBubbles, lastConfig);
      }, 300);
    });

    return { render };
  };
})();
