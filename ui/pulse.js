// Render starts this watcher after authentication. A pulse only asks about
// changes in the signed-in workspace. It never claims work or records a check-in.
var livePulse = (() => {
  let session;
  const route = () => {
    if (DEMO || !role || !state || state.role !== role) return null;
    if (mode === 'operations' && role === 'owner') return null;
    if (location.pathname === '/room' && role === 'owner') return 'owner/' + (state.compose_workspace || '');
    return location.pathname === '/agent' && labels.includes(role) ? 'agent/' + role : null;
  };
  function badge(count) {
    const el = $('#live-count');
    if (!el) return;
    el.hidden = !count;
    el.textContent = count ? String(count) : '';
    el.setAttribute?.('aria-label', '대기 중인 요청 ' + count + '건');
  }
  function reset() {
    clearTimeout(session?.timer);
    session = null;
    badge(0);
  }
  function current(s) {
    return session === s && !document.hidden && route() === s.key;
  }
  function schedule(s, ms) {
    clearTimeout(s.timer);
    if (current(s)) s.timer = setTimeout(() => poll(s), ms);
  }
  function start() {
    const key = route();
    if (!key) return reset();
    if (key !== session?.key) {
      reset();
      session = { key, count: 0, generation: 0 };
      schedule(session, 0);
    }
    // The navbar was recreated by render(). Reuse the last safe count.
    badge(session.count);
  }
  function delay(p) {
    if (p.mode === 'eco') return 60000;
    const fast = ['focus', 'urgent', 'realtime'].includes(p.mode);
    return fast && (!p.until || p.until > p.now) ? 5000 : 20000;
  }
  function changedSkill(skill) {
    return (
      role !== 'owner' &&
      skill?.role === role &&
      typeof skill.revision === 'string' &&
      skill.revision.length > 0 &&
      typeof skill.version === 'string' &&
      typeof skill.summary === 'string' &&
      typeof skill.instructions === 'string' &&
      (state.skill?.revision !== skill.revision || state.skill?.version !== skill.version)
    );
  }
  function applySkill(skill) {
    // Keep the panel name if the compact response only contains the new text.
    state = { ...state, skill: { ...(state.skill?.role === role ? state.skill : {}), ...skill } };
    const panel = $('#skill-' + role);
    if (mode === 'jobs' && panel) {
      // Keep focus, the disclosure state, and all other editors intact.
      for (const [selector, text] of [
        ['.skill-caption span', '버전 ' + skill.version],
        ['.skill-description', skill.summary],
        ['.skill-full small', '개정 ' + skill.revision],
        ['#instructions-' + role, skill.instructions],
      ]) {
        const el = panel.querySelector(selector);
        if (el) el.textContent = text;
      }
    }
    toast('최신 업무 지침을 불러왔습니다. 업무함에서 확인하세요.');
  }
  async function refresh(s) {
    if (!s.dirty || modal.open) return;
    if (mode === 'debate') {
      // A focused editor or an unsaved note postpones, never loses, the update.
      if (await discussion.sync()) s.dirty = false;
    } else if (mode === 'jobs') {
      if (
        document.activeElement?.id === 'search' ||
        document.activeElement?.matches?.('input, textarea, select, [contenteditable]') ||
        window.getSelection?.()?.toString()
      )
        return;
      await syncOpenBoard();
      if (mode === 'jobs' && !modal.open && document.activeElement?.id !== 'search') s.dirty = false;
    }
  }
  async function poll(s) {
    if (!current(s) || s.loading) return;
    // 소유자가 10분 넘게 화면을 만지지 않으면 조회 없이 다음 차례만 잡는다.
    if (typeof ownerAway === 'function' && ownerAway()) return schedule(s, 20000);
    const generation = s.generation,
      previous = state;
    let wait = 20000;
    s.loading = true;
    try {
      const revision = role !== 'owner' && state.skill?.role === role && state.skill.revision;
      const p = await api('live', { action: 'pulse', ...(revision ? { revision } : {}) });
      if (
        !current(s) ||
        generation !== s.generation ||
        previous !== state ||
        !p ||
        p.role !== role ||
        typeof p.marker !== 'string' ||
        !Number.isSafeInteger(p.active) ||
        p.active < 0
      )
        return;
      wait = delay(p);
      if (s.marker !== undefined && (p.marker !== s.marker || p.active !== s.count)) s.dirty = true;
      s.marker = p.marker;
      s.count = p.active;
      badge(s.count);
      if (changedSkill(p.skill)) {
        applySkill(p.skill);
        s.dirty = true;
      }
      await refresh(s);
    } catch {
      // Retain the last verified snapshot. Retry on a normal interval.
    } finally {
      s.loading = false;
      if (current(s)) schedule(s, generation === s.generation ? wait : 0);
    }
  }
  function wake() {
    if (session) {
      clearTimeout(session.timer);
      session.generation++;
    }
    if (!document.hidden) {
      start();
      if (session && !session.loading) schedule(session, 0);
    }
  }
  document.addEventListener('visibilitychange', wake);
  return { start, reset, wake };
})();
