// Scrolls text that doesn't fit to its end and back. Elements with the same text
// move in step: they start together and share one cycle, as long as the longest
// distance needs. An element with a shorter distance waits at its end.

const PX_PER_S = 30;
/** Pause at the start and at the end. */
const PAUSE_MS = 2000;

interface Member {
  distance: number;
  animation?: Animation;
}

const groups = new Map<string, Map<HTMLElement, Member>>();

/** Scrolls the element by distance px. Restarts all elements with the same text. */
export function startScroll(element: HTMLElement, text: string, distance: number): void {
  const group = groups.get(text) ?? new Map<HTMLElement, Member>();
  groups.set(text, group);
  group.set(element, { distance });
  const longest = Math.max(...[...group.values()].map((member) => member.distance));
  const duration = 2 * PAUSE_MS + (longest / PX_PER_S) * 1000;
  const now = document.timeline.currentTime;
  for (const [target, member] of group) {
    member.animation?.cancel();
    const start = "translateX(0)";
    const end = `translateX(${-member.distance}px)`;
    member.animation = target.animate(
      [
        { transform: start, offset: 0 },
        { transform: start, offset: PAUSE_MS / duration },
        { transform: end, offset: (PAUSE_MS + (member.distance / PX_PER_S) * 1000) / duration },
        { transform: end, offset: 1 },
      ],
      { duration, iterations: Infinity, direction: "alternate" },
    );
    member.animation.startTime = now;
  }
}

export function stopScroll(element: HTMLElement, text: string): void {
  const group = groups.get(text);
  group?.get(element)?.animation?.cancel();
  group?.delete(element);
  if (!group?.size) groups.delete(text);
}
