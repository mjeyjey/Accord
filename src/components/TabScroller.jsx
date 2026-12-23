import { useEffect, useRef, useState } from "react";

const Chev = ({ flip }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
    style={flip ? { transform: "scaleX(-1)" } : undefined} aria-hidden="true">
    <path d="M9 5l7 7-7 7" />
  </svg>
);

// Tab bar that shows a soft "›" / "‹" when more tabs are hidden off-screen.
export default function TabScroller({ children, activeTab }) {
  const ref = useRef(null);
  const [edge, setEdge] = useState({ l: false, r: false });
  const check = () => {
    const el = ref.current;
    if (!el) return;
    const l = el.scrollLeft > 4;
    const r = el.scrollWidth - el.clientWidth - el.scrollLeft > 4;
    setEdge((p) => (p.l === l && p.r === r ? p : { l, r }));
  };
  const scroll = (direction) => {
    ref.current?.scrollBy({ left: direction * ref.current.clientWidth * 0.75, behavior: "smooth" });
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wrapper = el.parentElement;
    let frame = 0;
    const scheduleCheck = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(check);
    };
    scheduleCheck();
    const ro = new ResizeObserver(scheduleCheck);
    ro.observe(el);
    if (wrapper) ro.observe(wrapper);
    Array.from(el.children).forEach((child) => ro.observe(child));
    const mo = new MutationObserver(scheduleCheck);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    el.addEventListener("transitionend", scheduleCheck);
    window.addEventListener("resize", check);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
      el.removeEventListener("transitionend", scheduleCheck);
      window.removeEventListener("resize", check);
    };
  }, []);
  useEffect(() => {
    const el = ref.current;
    const on = el?.querySelector(".on");
    if (!el || !on) return;
    const right = on.offsetLeft + on.offsetWidth;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    if (right >= el.scrollWidth - 1) el.scrollLeft = maxScroll;
    else if (on.offsetLeft < el.scrollLeft) el.scrollLeft = Math.max(0, on.offsetLeft - 40);
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth + 40;
    check();
  }, [activeTab]);
  useEffect(check);
  return (
    <div className="tabswrap" data-tour="cfg-tabs">
      <div className="tabs" ref={ref} onScroll={check}>{children}</div>
      {edge.l && <button type="button" className="tabedge l show" aria-label="Scroll configuration tabs left" onClick={() => scroll(-1)}><Chev flip /></button>}
      {edge.r && <button type="button" className="tabedge r show" aria-label="Scroll configuration tabs right" onClick={() => scroll(1)}><Chev /></button>}
    </div>
  );
}
