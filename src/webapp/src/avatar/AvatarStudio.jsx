import { useEffect, useRef, useState } from 'react';
import { Box, HardDrive, RefreshCw } from 'lucide-react';
import { useDisplayLanguage } from '../context/DisplayLanguageContext.jsx';
import { getPlatformAdapter } from '../utils/platformAdapter.js';
import { avatarCopy } from './avatarCopy.js';
import { sanitizeLook } from './avatarModel.js';
import { loadAvatar, rememberLook, restoreLook } from './avatarSource.js';
import AvatarStage from './AvatarStage.jsx';
import Wardrobe from './Wardrobe.jsx';
import './AvatarStudio.css';

function Studio({ model, copy, retry, temporary }) {
  const [layer, setLayer] = useState('skin');
  const [look, setLook] = useState(() => restoreLook(model));
  const [unsaved, setUnsaved] = useState(false);
  const edited = useRef(false);
  function change(patch) {
    edited.current = true;
    setLook(previous => sanitizeLook(model, { ...previous, ...patch }));
    setLayer('skin');
  }
  useEffect(() => {
    if (edited.current && !temporary) setUnsaved(!rememberLook(model, look));
  }, [model, look, temporary]);
  return <>
    <div className="twin-layout">
      <AvatarStage model={model} look={look} layer={layer} setLayer={setLayer} copy={copy} onRetry={retry} />
      <Wardrobe model={model} look={look} copy={copy} change={change} />
    </div>
    <footer>
      <span><HardDrive size={15} aria-hidden="true" />{copy.local}</span>
      {layer === 'skin' ? copy.note : <>
        {layer === 'muscle' && <span className="twin-muscle">{copy.estimatedMuscle}</span>}
        {model.groups.has('BoneCT') && <span className="twin-ct">{copy.real}</span>}
        {model.groups.has('BoneEstimate') && <span className="twin-bone">{copy.estimated}</span>}
        {copy.anatomy}
      </>}
      {unsaved && <span role="status">{copy.unsaved}</span>}
      <button className="twin-reset" type="button" onClick={retry}><RefreshCw size={14} aria-hidden="true" />{copy.retry}</button>
    </footer>
  </>;
}

export default function AvatarStudio() {
  const { effectiveLanguage } = useDisplayLanguage();
  const copy = avatarCopy(effectiveLanguage);
  const picker = useRef(null);
  const [source, setSource] = useState({});
  const [result, setResult] = useState(null);
  const platform = getPlatformAdapter();
  const retry = () => setSource({});
  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!active) return;
      const next = await loadAvatar(platform.readAvatar, source.file);
      if (active) setResult({ source, ...next });
    };
    queueMicrotask(load);
    return () => { active = false; };
  }, [source, platform]);

  const status = result?.source === source ? result.status : 'loading';
  return (
    <section className="twin glass-panel" aria-label={copy.title}>
      {status === 'ready'
        ? <Studio model={result.model} copy={copy} retry={retry} temporary={Boolean(source.file)} />
        : <div className="twin-placeholder">
          <Box size={38} aria-hidden="true" />
          <h3 role="status">{copy[status]}</h3>
          {status !== 'loading' && <>
            <p>{copy.setup}</p>
            {platform.app.mode === 'packaged' && <p>{copy.path}</p>}
            <input ref={picker} type="file" hidden accept=".glb" onChange={event => {
              const file = event.target.files?.[0];
              if (file) setSource({ file });
              event.target.value = '';
            }} />
            <div>
              <button type="button" onClick={() => picker.current.click()}>{copy.select}</button>
              {platform.capabilities.readAvatar && <button type="button" className="twin-reset" onClick={retry}>{copy.retry}</button>}
            </div>
          </>}
        </div>}
    </section>
  );
}
