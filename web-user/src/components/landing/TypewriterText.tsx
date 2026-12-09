import { useEffect, useState } from 'react';

const HOLD_MS = 2300;
const TYPING_MS = 1500;

interface TypewriterTextProps {
  text: string;
  mutedLines?: number[];
}

export function TypewriterText({ text, mutedLines = [] }: TypewriterTextProps) {
  const total = Array.from(text.replace(/\s/g, '')).length;
  const [revealed, setRevealed] = useState<number | null>(null);

  useEffect(() => {
    if (total === 0) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const interval = Math.min(150, TYPING_MS / total);
    let visible = 0;
    let timer: number | undefined;

    const schedule = () => {
      timer = window.setTimeout(() => {
        visible = (visible + 1) % (total + 1);
        setRevealed(visible);
        schedule();
      }, visible === total ? HOLD_MS : interval);
    };

    const syncPlayback = () => {
      window.clearTimeout(timer);
      setRevealed(motion.matches ? null : visible);
      if (!motion.matches && !document.hidden) schedule();
    };

    syncPlayback();
    motion.addEventListener('change', syncPlayback);
    document.addEventListener('visibilitychange', syncPlayback);
    return () => {
      window.clearTimeout(timer);
      motion.removeEventListener('change', syncPlayback);
      document.removeEventListener('visibilitychange', syncPlayback);
    };
  }, [text, total]);

  let index = 0;
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {text.split('\n').map((line, li) => (
          <span key={li} className={mutedLines.includes(li) ? 'typewriter-line typewriter-muted' : 'typewriter-line'}>
            {Array.from(line).map((ch, ci) => {
              if (/\s/.test(ch)) return <span key={ci}>{ch}</span>;
              const position = index++;
              const pending = revealed !== null && position >= revealed;
              const caret = position === revealed ? 'before'
                : revealed === total && position === total - 1 ? 'after'
                  : undefined;
              return (
                <span key={ci} data-pending={pending || undefined} data-caret={caret}>
                  {ch}
                </span>
              );
            })}
          </span>
        ))}
      </span>
    </>
  );
}
