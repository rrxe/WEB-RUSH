// Autopilot used for the menu attract-mode and for balance tests.
export function bot(s, skill = 0.9) {
  const p = s.p; const st = s._bot || (s._bot = { hold: 0 });
  const press = () => { if (!s.holding) s.press(); }, rel = () => { if (s.holding) s.release(); };
  if (s.phase === 'crash' || s.over) return;
  if (s.grounded) {
    const b = s.roof; if (!b) return;
    const pr = b.props.find(o => o.solid !== false && o.type !== 'billboard' && o.x - p.x > 1 && o.x - p.x < 6.5);
    const gate = b.props.find(o => o.type === 'gate' && o.x - p.x > 2 && o.x - p.x < 7.5);
    if (gate) { if (s.slideT <= 0 && !st.sl) { s.swipe('down'); st.sl = 1; } return; } st.sl = 0;
    const edge = b.x + b.w - p.x < 4 + (1 - skill) * 3;
    if (pr || edge) press(); else rel();
    return;
  }
  if (s.web.st === 'none') { if (s.holding) { st.hold += 1; if (st.hold > 6) { rel(); st.hold = 0; } } else press(); return; }
  st.hold = 0;
  if (s.web.st === 'attached') {
    const w = s.web; let x = p.x, y = p.y, vx = p.vx, vy = p.vy, ok = false;
    for (let i = 0; i < 200; i++) { vy -= 34 / 60; x += vx / 60; y += vy / 60; const b = s.roofAt(x); if (b && y - 1.8 <= b.h && vy < 0) { ok = y - 1.8 > b.h - 4; break; } if (y < 12) break; }
    const pastA = p.x > w.ax - 1 + (1 - skill) * 4;
    if (pastA && ok && (p.vy > 0 || s.speed > 20)) rel();
  }
}
