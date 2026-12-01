import { createContext, useContext, useEffect, useId, useState, type ReactNode } from 'react';
import { RichInline } from '../components/Rich.tsx';

/**
 * The reading is split into parts (see shared/remark-parts.ts). The lesson page says which
 * part is showing, and hears about each check as it's answered, to count them per part.
 */
export interface PartState {
  current: number;
  answered: (part: number, key: string) => void;
}
export const PartContext = createContext<PartState | null>(null);
const PartIndex = createContext<number>(-1);

/** The marker in a lesson file. The remark plugin replaces it, so this only shows if that didn't run. */
export function Part() {
  return null;
}

/** One part of the reading. Hidden parts stay mounted, so answers are kept when going back. */
export function PartSection({ index, children }: { index: string | number; title: string; children: ReactNode }) {
  const ctx = useContext(PartContext);
  const n = Number(index);
  return (
    <PartIndex.Provider value={n}>
      <div className="part-section" hidden={!!ctx && ctx.current !== n}>
        {children}
      </div>
    </PartIndex.Provider>
  );
}

/**
 * A question in the middle of the reading. With options, pick one and check it. Without,
 * write an answer in your own words, then compare. Either way, the explanation (the
 * children) only shows once you've had a go.
 */
export function Check({ question, options, answer, children }: { question: string; options?: string[]; answer?: number; children: ReactNode }) {
  const ctx = useContext(PartContext);
  const part = useContext(PartIndex);
  const key = useId();
  const [choice, setChoice] = useState<number | null>(null);
  const [typed, setTyped] = useState('');
  const [done, setDone] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    if (done) ctx?.answered(part, key);
  }, [done, ctx, part, key]);

  const isChoice = Array.isArray(options) && typeof answer === 'number';
  const right = isChoice && choice === answer;

  return (
    <aside className={`check ${done ? 'check-done' : ''}`} aria-label="Check yourself">
      <p className="check-label">Check yourself</p>
      <p className="check-question"><RichInline text={question} /></p>
      {isChoice ? (
        <div className="options">
          {options.map((opt, i) => (
            <label key={i} className={`option ${done && i === answer ? 'right' : ''} ${done && i === choice && i !== answer ? 'wrong' : ''}`}>
              <input type="radio" name={`check-${key}`} disabled={done} checked={choice === i} onChange={() => setChoice(i)} />
              <span><RichInline text={opt} /></span>
            </label>
          ))}
        </div>
      ) : (
        !done && (
          <textarea
            className="check-input"
            rows={2}
            aria-label="Your answer"
            placeholder="Your answer, in your own words. Only you see this."
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        )
      )}
      {!done ? (
        <div className="row">
          <button className="btn small" disabled={isChoice ? choice === null : !typed.trim()} onClick={() => setDone(true)}>
            {isChoice ? 'Check' : 'Compare with the answer'}
          </button>
          {!isChoice && (
            <button className="link-btn" onClick={() => { setGaveUp(true); setDone(true); }}>
              I'm not sure, show me
            </button>
          )}
        </div>
      ) : (
        <div className={`feedback ${!isChoice ? 'neutral' : right ? 'good' : 'bad'}`}>
          {isChoice && <p><strong>{right ? 'Right.' : 'Not quite. The answer is marked in green.'}</strong></p>}
          {!isChoice && typed.trim() && !gaveUp && (
            <p className="check-yours"><strong>You wrote:</strong> {typed}</p>
          )}
          {!isChoice && <p><strong>{gaveUp ? 'Here it is. Read it, then try saying it back in your own words.' : 'Compare with this:'}</strong></p>}
          {children}
        </div>
      )}
    </aside>
  );
}
