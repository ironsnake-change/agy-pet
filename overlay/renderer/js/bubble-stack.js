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
    const announcedCompleted = new Set();

    function render(bubbles, config) {
      lastBubbles = bubbles || [];
      lastConfig = config;

      if (config?.bubble) {
        stageEl.style.setProperty("--bubble-max-width", `${config.bubble.maxWidthPx || 280}px`);
        stageEl.style.setProperty("--bubble-max-lines", String(config.bubble.maxLines || 2));
      }

      if (lastBubbles.length === 0) {
        bubbleStackEl.classList.add("empty");
        bubbleStackEl.classList.remove("expanded");
        bubbleStackEl.classList.add("collapsed");
        bubbleStackEl.innerHTML = "";
        isExpanded = false;
        return;
      }

      bubbleStackEl.classList.remove("empty");
      bubbleStackEl.classList.toggle("expanded", isExpanded && lastBubbles.length > 1);
      bubbleStackEl.classList.toggle("collapsed", !(isExpanded && lastBubbles.length > 1));

      const maxLayers = config?.bubble?.maxCollapsedLayers || 3;
      const privacyMode = Boolean(config?.bubble?.privacyMode);

      for (const b of lastBubbles) {
        if (b.status === "completed" && !announcedCompleted.has(b.conversationId)) {
          announcedCompleted.add(b.conversationId);
          onCompletedCue("done");
        } else if (b.status === "running") {
          announcedCompleted.delete(b.conversationId);
        }
      }

      bubbleStackEl.innerHTML = "";

      lastBubbles.forEach((b, idx) => {
        const card = document.createElement("div");
        card.className = `bubble-card status-${b.status}`;
        card.dataset.conversationId = b.conversationId;
        card.dataset.stackIdx = String(Math.min(idx, maxLayers - 1));
        if (idx >= maxLayers) {
          card.dataset.hiddenLayer = "true";
        }

        const dismissBtn = document.createElement("button");
        dismissBtn.className = "btn-dismiss";
        dismissBtn.title = "关闭气泡";
        dismissBtn.innerHTML = ICON_CLOSE;
        dismissBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          onDismiss(b.conversationId);
        });
        card.appendChild(dismissBtn);

        const content = document.createElement("div");
        content.className = "bubble-content";

        const header = document.createElement("div");
        header.className = "bubble-header";

        const dot = document.createElement("span");
        dot.className = "status-dot";
        header.appendChild(dot);

        const title = document.createElement("span");
        title.className = "project-name";
        title.textContent = b.projectName || "Antigravity";
        title.title = b.projectName || "";
        header.appendChild(title);

        if (b.subagentCount > 0) {
          const subPill = document.createElement("span");
          subPill.className = "meta-pill";
          subPill.textContent = `${b.subagentCount} agents`;
          header.appendChild(subPill);
        }

        if (!isExpanded && idx === 0 && lastBubbles.length > 1) {
          const stackBadge = document.createElement("span");
          stackBadge.className = "stack-count-badge";
          stackBadge.textContent = `+${lastBubbles.length - 1}`;
          header.appendChild(stackBadge);
        }

        const body = document.createElement("div");
        body.className = "bubble-body";
        if (privacyMode) {
          body.classList.add("privacy-redacted");
          body.textContent = statusSummaryText(b);
        } else {
          body.textContent = b.latestResponse || statusSummaryText(b);
        }

        content.appendChild(header);
        content.appendChild(body);
        card.appendChild(content);

        const right = document.createElement("div");
        right.className = "bubble-right";

        const jumpBtn = document.createElement("button");
        jumpBtn.className = "btn-jump";
        jumpBtn.title = "将 Antigravity 切换到最上层并直达该项目";
        jumpBtn.innerHTML = `<span>直达</span>${ICON_JUMP}`;
        jumpBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          onFocus(b);
        });
        right.appendChild(jumpBtn);

        if (b.status === "completed") {
          const check = document.createElement("div");
          check.className = "done-check";
          check.title = "项目已完成，点击检看";
          check.innerHTML = ICON_CHECK;
          right.appendChild(check);
        }

        card.appendChild(right);
        card.addEventListener("click", () => onFocus(b));

        bubbleStackEl.appendChild(card);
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
