import { useEffect, useRef, useState } from 'react';
import { Bone, Activity, PersonStanding, Minus, Plus, Scan, ScanFace, Rotate3D } from 'lucide-react';
import { startStudio } from './studioRenderer.js';

const icons = { skin: PersonStanding, muscle: Activity, bones: Bone };

export default function AvatarStage({ model, look, layer, setLayer, copy, onRetry }) {
  const host = useRef(null);
  const controller = useRef(null);
  const last = useRef(null);
  const [status, setStatus] = useState('loading');
  const [preset, setPreset] = useState('front');
  useEffect(() => {
    const studio = startStudio(host.current, model, setStatus);
    controller.current = studio;
    return () => {
      controller.current = null;
      studio.dispose();
    };
  }, [model]);
  useEffect(() => { controller.current?.dress(look, layer); }, [look, layer]);

  function aim(name) {
    controller.current?.aim(name);
    setPreset(name);
  }
  function pointerDown(event) {
    if (!event.isPrimary || event.button > 1) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    last.current = { x: event.clientX, y: event.clientY };
  }
  function pointerMove(event) {
    const el = event.currentTarget;
    if (!last.current || !el.hasPointerCapture(event.pointerId)) return;
    const dx = (event.clientX - last.current.x) / el.clientWidth;
    const dy = (event.clientY - last.current.y) / el.clientHeight;
    last.current = { x: event.clientX, y: event.clientY };
    controller.current?.move(dx, dy, event.shiftKey || event.buttons === 4);
    setPreset(null);
  }
  function keyDown(event) {
    const arrows = { ArrowLeft: [-.04, 0], ArrowRight: [.04, 0], ArrowUp: [0, -.07], ArrowDown: [0, .07] };
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (Object.hasOwn(arrows, event.key)) {
      controller.current?.move(...arrows[event.key], event.shiftKey);
      setPreset(null);
    } else if (event.key === 'Home') aim('front');
    else if (['+', '=', '-'].includes(event.key)) controller.current?.zoom(event.key === '-' ? .8 : 1.25);
    else return;
    event.preventDefault();
  }
  return (
    <section className="twin-stage" aria-label={copy.title} data-renderer={status}>
      <div ref={host} className="twin-viewport" role="img" tabIndex={0} aria-label={copy.title + '. ' + copy.keyboard}
        onPointerDown={pointerDown} onPointerMove={pointerMove} onLostPointerCapture={() => { last.current = null; }}
        onKeyDown={keyDown} />
      {status === 'loading' && <p role="status" className="twin-center">{copy.loading}</p>}
      {status === 'failed' && <div role="alert" className="twin-center">
        <p>{copy.failed}</p><button type="button" onClick={onRetry}>{copy.retry}</button>
      </div>}
      <div className="twin-layers" role="group" aria-label={copy.layers}>
        {model.layers.map(key => {
          const Icon = icons[key];
          return <button type="button" key={key} onClick={() => setLayer(key)} aria-pressed={key === layer}>
            <Icon size={18} aria-hidden="true" />{copy[key]}
          </button>;
        })}
      </div>
      <div className="twin-zoom">
        <button type="button" aria-label={copy.zoomIn} title={copy.zoomIn} onClick={() => controller.current?.zoom(1.25)}><Plus size={18} /></button>
        <button type="button" aria-label={copy.zoomOut} title={copy.zoomOut} onClick={() => controller.current?.zoom(.8)}><Minus size={18} /></button>
        <button type="button" aria-label={copy.fit} title={copy.fit} onClick={() => aim('front')}><Scan size={17} /></button>
      </div>
      <div className="twin-view">
        <div className="twin-angles">
          {['front', 'side', 'back', 'face'].map(key => (
            <button type="button" key={key} aria-pressed={preset === key} onClick={() => aim(key)}>
              {key === 'face' && <ScanFace size={16} aria-hidden="true" />}{copy[key]}
            </button>
          ))}
        </div>
        <span><Rotate3D size={14} aria-hidden="true" />{copy.drag}{status === 'software' && ' · ' + copy.software}</span>
      </div>
    </section>
  );
}
