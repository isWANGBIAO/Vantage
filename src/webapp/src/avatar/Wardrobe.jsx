import { useEffect, useRef } from 'react';
import { Check, RotateCcw, UserRound } from 'lucide-react';
import { initialLook, optionsFor, palette } from './avatarModel.js';
import { paintPreviews } from './avatarPreviews.js';

export default function Wardrobe({ model, look, change, copy }) {
  const host = useRef(null);
  useEffect(() => {
    if (!window.Worker) return;
    return paintPreviews(host.current, model);
  }, [model]);

  return (
    <aside className="twin-options" ref={host} aria-label={copy.studio}>
      <header>
        <h3>{copy.studio}</h3>
        <button type="button" className="twin-reset" onClick={() => change(initialLook)}>
          <RotateCcw size={15} aria-hidden="true" />{copy.reset}
        </button>
      </header>
      {Object.entries(optionsFor(model)).map(([slot, names]) => {
        const color = slot + 'Color';
        const canTint = slot !== 'hair' && look[slot] !== 'none';
        return (
          <section key={slot} className="twin-slot" aria-label={copy[slot]}>
            <div className="twin-slottitle">
              <h4>{copy[slot]}</h4>
              {canTint && (
                <div className="twin-palette" role="group" aria-label={copy[slot] + ' ' + copy.color}>
                  {Object.entries(palette).map(([id, hex]) => (
                    <button type="button" key={id} style={{ '--tone': hex }}
                      aria-pressed={look[color] === id} aria-label={copy[id]} title={copy[id]}
                      onClick={() => change({ [color]: id })} />
                  ))}
                </div>
              )}
            </div>
            <div className="twin-choices">
              {names.map(name => (
                <button type="button" key={name} aria-pressed={look[slot] === name}
                  onClick={() => change({ [slot]: name })}>
                  {name === 'none'
                    ? <UserRound className="twin-empty-top" size={23} strokeWidth={1.3} aria-hidden="true" />
                    : <canvas data-item={name} aria-hidden="true" />}
                  <span>{copy[name]}</span>
                  {look[slot] === name && <Check className="twin-check" size={15} strokeWidth={3} aria-hidden="true" />}
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </aside>
  );
}
