// 긴 대화를 "책처럼" PDF로: 메시지 단위 페이지 분할, SVG 보존, canvas 이미지만 치환.
// 헤더/푸터 제거, 배경 흰색 통일, SVG 과대 확대 방지 반영판.

(async () => {
  if (window.__BOOK_PDF_RUNNING__) return;
  window.__BOOK_PDF_RUNNING__ = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cleanup = [];
  const startScrollY = window.scrollY;

  // 진행 오버레이
  const overlay = document.createElement("div");
  overlay.style.cssText = `
    position: fixed; z-index: 2147483647; left: 16px; top: 16px;
    background: rgba(17,17,17,.92); color: #fff; padding: 10px 12px; border-radius: 10px;
    font: 13px/1.5 system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial; box-shadow: 0 6px 20px rgba(0,0,0,.35);
  `;
  overlay.textContent = "대화 로딩/준비 중...";
  document.documentElement.appendChild(overlay);
  cleanup.push(() => overlay.remove());

  // 스무스 스크롤/오버스크롤 끄기
  const style = document.createElement("style");
  style.textContent = `
    * { scroll-behavior: auto !important; }
    html, body { overscroll-behavior: contain !important; }
  `;
  document.documentElement.appendChild(style);
  cleanup.push(() => style.remove());

  // 대화 영역 탐색
  const guessConversationRoot = () => {
    const candidates = [
      '[data-testid="conversation"], [data-testid="conversation-main"]',
      "main",
      "#__next main",
      "body"
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return document.body;
  };
  const root = guessConversationRoot();

  // 메시지 수집
  const collectMessages = () => {
    const sels = [
      '[data-message-author-role]',
      '[data-testid^="conversation-turn-"]',
      'article'
    ];
    let nodes = [];
    for (const s of sels) nodes = nodes.concat([...root.querySelectorAll(s)]);
    const seen = new Set();
    nodes = nodes.filter((n) => (seen.has(n) ? false : (seen.add(n), true)));

    const msgs = [];
    for (const el of nodes) {
      let role =
          el.getAttribute("data-message-author-role")?.toLowerCase() ||
          el.querySelector("[data-message-author-role]")?.getAttribute("data-message-author-role")?.toLowerCase() ||
          (el.querySelector('[data-testid="user-avatar"], img[alt*="user" i]') ? "user" : "assistant");
      const contentEl =
          el.querySelector(
              '.markdown, .prose, [data-testid="assistant-response"], [data-testid="user-message"], .whitespace-pre-wrap, .overflow-x-auto'
          ) || el;
      if (contentEl && contentEl.innerHTML.trim()) {
        msgs.push({ role, el: contentEl });
      }
    }
    if (!msgs.length) msgs.push({ role: "conversation", el: root });
    return msgs;
  };

  // 레이지 요소 준비
  document.querySelectorAll("img[loading='lazy']").forEach((img) => { try { img.loading = "eager"; } catch {} });
  window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  await sleep(150);

  const messages = collectMessages();
  const totalMsgs = messages.length;

  // canvas → img 치환(복제 시 적용)
  const cloneAndFixNode = (node) => {
    const clone = node.cloneNode(true);

    // canvas를 렌더 결과 이미지로 대체 (CORS로 실패하면 원본 유지)
    const canvases = node.querySelectorAll("canvas");
    const canvasClones = clone.querySelectorAll("canvas");
    canvases.forEach((cv, i) => {
      const cc = canvasClones[i];
      try {
        const dataUrl = cv.toDataURL("image/png");
        const img = new Image();
        img.src = dataUrl;
        const rect = cv.getBoundingClientRect();
        if (rect.width) img.style.width = rect.width + "px";
        img.style.height = "auto";
        cc.replaceWith(img);
      } catch {}
    });

    // 불필요한 UI 제거
    clone.querySelectorAll("button").forEach((b) => b.remove());
    clone.querySelectorAll("svg[aria-hidden='true']").forEach((s) => s.remove());

    return clone;
  };

  const titleBase =
      document.querySelector('[data-testid="conversation-title"], h1')?.textContent?.trim() ||
      document.title.replace(/\s*\|\s*ChatGPT.*$/i, "").trim() || "ChatGPT_대화";

  const escapeHtml = (s) =>
      String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // 새 창 생성 (헤더/푸터 없음 + 흰 배경 + SVG 클램프)
  const openVolume = (partIdx, partsTotal) => {
    const w = window.open("", "_blank");
    if (!w) throw new Error("팝업 차단됨");
    const docTitle = partsTotal > 1 ? `${titleBase} (Part ${partIdx}/${partsTotal})` : titleBase;

    const css = `
      @page { size: A4; margin: 18mm; } /* 시스템 머리말/꼬리말은 인쇄 대화창에서 해제 가능 */
      html, body { margin: 0; padding: 0; background: #fff; }
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; background: #fff; }
      .wrap { max-width: 780px; margin: 0 auto; padding: 0; background: #fff; }

      /* 전역: 배경 흰색 통일, 포지션/폭 안정화 */
      .wrap, .wrap * { background: #fff !important; }
      .wrap * { max-width: 100% !important; position: static !important; }

      /* SVG 과도 확대 방지(폭 100%, 자동 높이, 페이지 최대 높이 클램프) */
      .wrap svg { 
        width: auto !important; 
        max-width: 100% !important; 
        height: auto !important; 
        max-height: 240mm !important; 
        page-break-inside: avoid; break-inside: avoid;
      }

      /* 이미지/표/코드 등 분할 방지 */
      img, svg, table, pre, code, blockquote { page-break-inside: avoid; break-inside: avoid; }

      /* "책처럼" 메시지 블록 (배경 흰색 통일) */
      .msg { 
        border: 1px solid #e5e7eb; border-radius: 12px; 
        padding: 12px 14px; margin: 12px 0;
        page-break-inside: avoid; break-inside: avoid;
        background: #fff !important;
      }
      .msg.user { background: #fff !important; }
      .role { font-size: 12px; font-weight: 600; color:#444; margin-bottom: 6px; }

      /* 타이포 */
      .wrap, .wrap * {
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue",
                     Arial, "Apple SD Gothic Neo", "Noto Sans KR", "Noto Sans CJK KR", sans-serif;
        line-height: 1.65;
        word-break: keep-all;
      }
      p { margin: 0 0 10px; }

      /* 코드 블록 */
      pre { white-space: pre-wrap; word-wrap: break-word; border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px; background: #fff !important; }
      code { white-space: pre-wrap; word-wrap: break-word; background: #fff !important; }

      /* 제목은 페이지 끝에서 끊기지 않도록 */
      h1, h2, h3 { page-break-after: avoid; }
    `;

    w.document.open();
    w.document.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${escapeHtml(docTitle)}</title>
<style>${css}</style>
</head>
<body>
  <div class="wrap" id="wrap"></div>
</body>
</html>`);
    w.document.close();
    return w;
  };

  // 초장문 자동 분권
  const CHUNK = 250;
  const NEED_SPLIT = totalMsgs > 400;
  const parts = NEED_SPLIT ? Math.ceil(totalMsgs / CHUNK) : 1;

  overlay.textContent = NEED_SPLIT
      ? `매우 긴 대화 감지: ${totalMsgs}개 메시지 → ${parts}권으로 분할 준비 중...`
      : `메시지 ${totalMsgs}개 준비 완료, 인쇄 문서 생성 중...`;

  // 파트별 생성
  for (let partIdx = 0; partIdx < parts; partIdx++) {
    const from = NEED_SPLIT ? partIdx * CHUNK : 0;
    const to = NEED_SPLIT ? Math.min(totalMsgs, from + CHUNK) : totalMsgs;
    const subset = messages.slice(from, to);

    overlay.textContent = `문서 구성 중... (${from + 1}–${to}/${totalMsgs})`;
    const w = openVolume(partIdx + 1, parts);
    const wrap = () => w.document.getElementById("wrap");

    // 원문 스타일 일부 복제(필요 시). 단, 우리 !important 규칙이 우선.
    try {
      [...document.querySelectorAll('link[rel="stylesheet"], style')].forEach((node) => {
        const cloned = node.cloneNode(true);
        w.document.head.appendChild(cloned);
      });
    } catch {}

    // 메시지 렌더
    for (let i = 0; i < subset.length; i++) {
      overlay.textContent = `문서 구성 중... (${from + i + 1}–${to}/${totalMsgs})`;
      const { role, el } = subset[i];
      const sec = w.document.createElement("section");
      sec.className = `msg ${role || ""}`.trim();
      const roleEl = w.document.createElement("div");
      roleEl.className = "role";
      roleEl.textContent = (role || "MESSAGE").toUpperCase();
      const contentHolder = w.document.createElement("div");
      contentHolder.className = "content";
      const cloned = cloneAndFixNode(el);
      contentHolder.appendChild(w.document.importNode(cloned, true));
      sec.appendChild(roleEl);
      sec.appendChild(contentHolder);
      wrap().appendChild(sec);
      if (i % 20 === 0) await sleep(0);
    }

    // 자원 로드 대기 후 인쇄
    await new Promise((resolve) => {
      const imgs = Array.from(w.document.images);
      const pending = imgs.map((img) =>
          img.complete ? Promise.resolve() : new Promise((r) => (img.onload = img.onerror = r))
      );
      Promise.all(pending).then(() => setTimeout(resolve, 200));
    });

    w.focus();
    w.print();
  }

  overlay.textContent = "완료!";
  await sleep(600);

  window.scrollTo(0, startScrollY);
  cleanup.forEach((fn) => { try { fn(); } catch {} });
  window.__BOOK_PDF_RUNNING__ = false;
})();
