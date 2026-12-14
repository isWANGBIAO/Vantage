import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { Video } from 'lucide-react';
import { buildBackendUrl, fetchBackendJson } from '../utils/backendRequest';
import { useDisplayLanguage } from '../context/DisplayLanguageContext.jsx';
import { createCameraPreviewLifecycle } from '../utils/cameraPreviewLifecycle.js';

export default function CameraFeed({ isVisible = false, privacyRevealed = false }) {
    const { t } = useDisplayLanguage();
    const [status, setStatus] = useState({
        online: false,
        show_person_box: true,
        camera_frame_dark: false,
    });
    const [toggling, setToggling] = useState(false);
    const statusErrorLoggedRef = useRef(false);
    const previewRef = useRef(null);
    const imageRef = useRef(null);
    const previewSessionRef = useRef(0);
    const [preview, setPreview] = useState({ attempt: 0, phase: 'idle' });
    const [retryGeneration, setRetryGeneration] = useState(0);
    const previewEnabled = status.online && isVisible && privacyRevealed;
    const previewLive = previewEnabled && preview.phase === 'live';

    useLayoutEffect(() => {
        if (!previewEnabled) {
            setPreview({ attempt: 0, phase: 'idle' });
            return undefined;
        }
        const session = ++previewSessionRef.current;
        const lifecycle = createCameraPreviewLifecycle({ onChange: state => setPreview({ ...state, session }) });
        previewRef.current = { lifecycle, session };
        return () => {
            lifecycle.close();
            if (previewRef.current?.session === session) previewRef.current = null;
        };
    }, [previewEnabled, retryGeneration]);

    useEffect(() => {
        if (!previewEnabled || previewRef.current?.session !== preview.session) return undefined;
        const { lifecycle, session } = previewRef.current;
        const image = imageRef.current;
        const timer = setInterval(() => {
            if (previewRef.current?.session === session && imageRef.current) {
                lifecycle.observe(preview.attempt, imageRef.current);
            }
        }, 500);
        return () => {
            clearInterval(timer);
            image?.removeAttribute('src');
        };
    }, [previewEnabled, preview.session, preview.attempt]);

    useEffect(() => {
        if (!isVisible) {
            return undefined;
        }

        const checkStatus = async () => {
            try {
                const data = await fetchBackendJson('/api/v1/system/status', { retryPolicy: 'poll' });
                setStatus({
                    online: data.camera_online,
                    show_person_box: data.show_person_box,
                    camera_frame_dark: Boolean(data.camera_frame_dark),
                });
            } catch (err) {
                if (!statusErrorLoggedRef.current) {
                    statusErrorLoggedRef.current = true;
                    console.error("Failed to fetch camera status", err);
                }
                setStatus(prev => ({ ...prev, online: false }));
            }
        };

        checkStatus();
        const interval = setInterval(checkStatus, 5000);
        return () => clearInterval(interval);
    }, [isVisible]);

    return (
        <div className="glass-panel dashboard-media-card dashboard-camera">
            <div className="dashboard-media-heading">
                <h3><Video aria-hidden="true" />{t('dashboard.camera_feed')}</h3>
                <div className="camera-feed-status" data-online={status.online}>
                    {previewLive ? t('camera_feed.live') : (status.online ? t('camera_feed.ready_short') : t('camera_feed.offline'))}
                </div>
            </div>
            {previewEnabled && preview.phase !== 'idle' && (
                <img
                    ref={imageRef}
                    key={`${preview.session}:${preview.attempt}`}
                    src={`${buildBackendUrl('/api/v1/camera/stream')}?retry=${preview.session}-${preview.attempt}`}
                    alt={t('camera_feed.live_stream_alt')}
                    onLoad={() => {
                        if (previewRef.current?.session === preview.session) previewRef.current.lifecycle.loaded(preview.attempt);
                    }}
                    onError={() => {
                        if (previewRef.current?.session === preview.session) previewRef.current.lifecycle.failed(preview.attempt);
                    }}
                    className="dashboard-media-image"
                />
            )}
            {!previewEnabled && (
                <div className="dashboard-media-placeholder">
                    {status.online && isVisible && !privacyRevealed
                        ? t('camera_feed.show_stream')
                        : (status.online ? t('camera_feed.ready') : t('camera_feed.disconnected'))}
                </div>
            )}

            {previewEnabled && preview.phase !== 'live' && (
                <div className="camera-preview-recovery">
                    <span>{t(preview.phase === 'failed' ? 'camera_feed.stream_failed' : 'camera_feed.connecting')}</span>
                    {preview.phase === 'failed' && (
                        <button onClick={() => setRetryGeneration(value => value + 1)}>{t('camera_feed.retry')}</button>
                    )}
                </div>
            )}

            <div className="dashboard-media-footer">
                {previewEnabled && status.camera_frame_dark && (
                    <div className="camera-feed-dark-warning">
                        {t('camera_feed.dark_frame')}
                    </div>
                )}
                {previewEnabled && (
                    <button
                        type="button"
                        className="camera-detection-toggle"
                        aria-pressed={status.show_person_box}
                        onClick={async () => {
                            setToggling(true);
                            try {
                                const data = await fetchBackendJson('/api/v1/camera/detection/toggle', {
                                    method: 'POST',
                                    retryPolicy: 'mutation',
                                });
                                setStatus(prev => ({ ...prev, show_person_box: data.show_person_box }));
                            } catch (err) {
                                console.error("Toggle error", err);
                            }
                            setToggling(false);
                        }}
                        disabled={toggling}
                        title={status.show_person_box ? t('camera_feed.disable_detection') : t('camera_feed.enable_detection')}
                    >
                        {status.show_person_box ? t('camera_feed.detecting') : t('camera_feed.detection_off')}
                    </button>
                )}
            </div>
        </div>
    );
}
