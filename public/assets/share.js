(() => {
  'use strict';
  const { text, info, T } = VoxUI;
  const data = VoxUI.data('share-data'),
    canvas = document.getElementById('poster');
  if (!data || !canvas) return;
  const button = document.getElementById('download-poster');
  const selector = document.getElementById('poster-question');
  const ctx = canvas.getContext('2d');
  const ink = '#262820',
    muted = '#586057';
  const accent = /^#[0-9a-f]{6}$/i.test(data.accent) ? data.accent : '#f8c91c';
  const qr = window.qrcode?.(0, 'M');

  function linesFor(value, width, maxLines) {
    const lines = [];
    let line = '';
    for (const char of Array.from(value)) {
      if (line && ctx.measureText(line + char).width > width) {
        const space = line.lastIndexOf(' ');
        lines.push((space > 0 ? line.slice(0, space) : line).trim());
        line = space > 0 ? line.slice(space + 1) : '';
      }
      line += char;
    }
    if (line.trim()) lines.push(line.trim());
    if (lines.length > maxLines) {
      const last = Array.from(lines[maxLines - 1]);
      while (last.length && ctx.measureText(last.join('') + '…').width > width) last.pop();
      lines[maxLines - 1] = last.join('') + '…';
    }
    return lines.slice(0, maxLines);
  }
  function paragraph(value, y, font, step, maxLines) {
    ctx.font = font;
    for (const line of linesFor(value, 538, maxLines)) {
      ctx.fillText(line, 45, y);
      y += step;
    }
    return y;
  }
  function drawQuestion(q) {
    ctx.fillStyle = muted;
    ctx.font = '500 23px system-ui';
    ctx.fillText(
      text(
        '累计 ' + data.report.total + ' 份答卷',
        data.report.total + (data.report.total === 1 ? ' response' : ' responses')
      ),
      45,
      370
    );
    ctx.fillStyle = ink;
    let y = paragraph(q.title, 438, '650 31px system-ui', 39, 2);
    ctx.font = '22px system-ui';
    ctx.fillStyle = muted;
    const count = text(
      q.answerCount + ' 人回答本题',
      q.answerCount + (q.answerCount === 1 ? ' respondent' : ' respondents')
    );
    ctx.fillText(count, 45, y + 2);
    y += 54;
    for (const o of q.options.slice(0, 6)) {
      ctx.fillStyle = ink;
      ctx.font = '23px system-ui';
      ctx.fillText(linesFor(o.label, 372, 1)[0] || '', 45, y);
      ctx.textAlign = 'right';
      ctx.fillText(o.count + ' · ' + o.percent + '%', 585, y);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#e6e5de';
      ctx.fillRect(45, y + 12, 540, 7);
      ctx.fillStyle = accent;
      ctx.fillRect(45, y + 12, (540 * o.percent) / 100, 7);
      y += 57;
    }
    if (q.options.length > 6) {
      ctx.fillStyle = muted;
      ctx.font = '20px system-ui';
      ctx.fillText(text('前 6 项 · 扫码查看全部结果', 'First six options · Scan for all results'), 45, y);
      y += 34;
    }
    canvas.setAttribute(
      'aria-label',
      [
        data.title,
        q.title,
        count,
        ...q.options.slice(0, 6).map((o) => o.label + ' ' + o.count + ' · ' + o.percent + '%')
      ].join(' · ')
    );
    return y;
  }
  function draw() {
    const q = data.report?.questions[Number(selector?.value || 0)];
    canvas.height = q ? 812 + Math.min(6, q.options.length) * 57 + (q.options.length > 6 ? 34 : 0) : 760;
    ctx.fillStyle = '#fffdf7';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, canvas.width, 12);
    ctx.fillStyle = ink;
    ctx.font = '650 28px system-ui';
    ctx.fillText(text('众声  VoxPop', 'VoxPop'), 45, 82);
    paragraph(data.title, q ? 160 : 210, '650 43px system-ui', 56, q ? 3 : 4);
    if (q) drawQuestion(q);
    else {
      ctx.fillStyle = muted;
      ctx.font = '23px system-ui';
      ctx.fillText(data.policy, 45, 469, 535);
    }
    const divider = canvas.height - 254,
      top = divider + 34;
    ctx.fillStyle = '#dedfd8';
    ctx.fillRect(44, divider, 542, 2);
    const count = qr.getModuleCount(),
      cell = Math.max(1, Math.floor(180 / (count + 8)));
    ctx.fillStyle = 'white';
    ctx.fillRect(42, top, (count + 8) * cell, (count + 8) * cell);
    ctx.fillStyle = '#20231f';
    for (let row = 0; row < count; row++)
      for (let col = 0; col < count; col++) {
        if (qr.isDark(row, col)) ctx.fillRect(42 + (col + 4) * cell, top + (row + 4) * cell, cell, cell);
      }
    ctx.font = '600 26px system-ui';
    ctx.fillText(text('扫码打开问卷', 'Scan to open poll'), 244, top + 68);
    ctx.font = '20px system-ui';
    ctx.fillText(new URL(data.link).host, 244, top + 110, 334);
  }
  try {
    qr.addData(data.link);
    qr.make();
    draw();
  } catch {
    button.disabled = true;
    canvas.closest('.poster-wrap').hidden = true;
    info(T('posterFailed'));
    return;
  }
  selector?.addEventListener('change', draw);
  button.addEventListener('click', () =>
    canvas.toBlob((blob) => {
      if (!blob) {
        info(T('posterFailed'));
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download =
        'voxpop-' +
        new URL(data.link).pathname.split('/').pop() +
        (data.report ? '-results' : '') +
        '-' +
        document.documentElement.lang +
        '.png';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 2000);
    }, 'image/png')
  );
})();
