import type { KeyboardEvent } from "react";

/**
 * Arrow-key movement for a radio group, as the ARIA pattern has it: the group
 * is one tab stop (the checked option), and the arrows, Home and End move the
 * choice and the focus together.
 */
export function radioKeys(index: number, count: number, choose: (next: number) => void) {
  return (event: KeyboardEvent<HTMLButtonElement>): void => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    let next = -1;
    if (step !== 0) next = (index + step + count) % count;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    if (next < 0) return;
    event.preventDefault();
    choose(next);
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    buttons?.[next]?.focus();
  };
}
