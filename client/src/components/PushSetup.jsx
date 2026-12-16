import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { useNotification } from '../hooks/useNotification';
import {
    permission,
    pushEnvironment,
    currentSubscription,
    subscribePush,
    unsubscribePush,
    browserInfo,
    deniedSteps,
} from '../utils/browserNotify';

/**
 * 이 기기에서 알림을 받을지 정하는 부분.
 *
 * 각자 개인 기기를 쓰기 때문에 환경이 제각각이다 — PC 크롬, 갤럭시 탭 크롬, 아이패드 사파리…
 * 안 되는 이유를 '지원하지 않습니다' 한 줄로 뭉개면 사용자는 뭘 해야 할지 알 수 없다.
 * 그래서 걸린 사람에게는 그 사람에게 맞는 다음 행동만 보여준다.
 *
 * 알림을 쓰는 다른 기능이 생겨도 이 컴포넌트를 그대로 쓴다.
 */

/**
 * 이유별로 '무엇을 하면 되는지'는 번역 파일(notifications.json의 push.guides)에 있다.
 * denied는 브라우저마다 경로가 완전히 달라서 고정 문구를 두지 않고 deniedSteps()가 지금 쓰는 브라우저에 맞는 순서를 준다.
 */
const GUIDE_REASONS = ['ios-home-screen', 'ios-wrong-browser', 'insecure', 'unsupported'];

/** 갤럭시 등 안드로이드에서만 필요한 추가 안내. 기능은 되는데 기기가 늦추는 경우다. */
const isAndroid = () => typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent);

function PushSetup() {
    const { t } = useTranslation('notifications');
    const { notify } = useNotification();
    const [pushOn, setPushOn] = useState(false);
    const [busy, setBusy] = useState(false);
    const [perm, setPerm] = useState(permission());
    const [openTips, setOpenTips] = useState(false);
    const env = pushEnvironment();

    const authCfg = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });

    /** browserNotify가 서버를 부를 때 쓰는 통로. 토큰은 여기서 붙인다. */
    const api = async (/** @type {string} */ path, /** @type {any} */ body) => {
        const res = body === undefined ? await axios.get(path, authCfg()) : await axios.post(path, body, authCfg());
        return res.data;
    };

    const refresh = useCallback(async () => {
        const sub = await currentSubscription();
        if (!sub) return setPushOn(false);
        try {
            // 브라우저에는 구독이 남아 있는데 서버에 없을 수 있다(다른 기기에서 정리했거나 DB를 비웠거나).
            const res = await axios.post('/api/push/status', { endpoint: sub.endpoint }, authCfg());
            setPushOn(Boolean(res.data?.registered));
        } catch {
            setPushOn(false);
        }
    }, []);

    useEffect(() => {
        // refresh는 await 뒤에야 setState한다(구독 조회 → 서버 확인). effect 본문의 동기 setState가 아니라 규칙 오탐.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void refresh();
    }, [refresh]);

    const enable = async () => {
        setBusy(true);
        try {
            const r = await subscribePush(api);
            if (r.ok) {
                setPerm(permission());
                await refresh();
                notify(t('push.enabled'), { icon: '🔔' });
            } else {
                setPerm(permission());
                notify(r.advice || t('push.allowPrompt'), { icon: '🔕', duration: 0 });
            }
        } catch {
            notify(t('push.enableFailed'), { icon: '⚠️' });
        } finally {
            setBusy(false);
        }
    };

    const disable = async () => {
        setBusy(true);
        try {
            await unsubscribePush(api);
            setPushOn(false);
            notify(t('push.disabled'), { icon: '🔕' });
        } finally {
            setBusy(false);
        }
    };

    // 차단된 경우는 브라우저별 경로를 그때그때 만든다. 나머지는 고정 안내.
    const guide = env.ok
        ? null
        : env.reason === 'denied'
          ? { title: t('push.guides.denied.title', { browser: browserInfo().name }), steps: deniedSteps() }
          : GUIDE_REASONS.includes(env.reason)
            ? {
                  title: t(`push.guides.${env.reason}.title`),
                  steps: /** @type {string[]} */ (t(`push.guides.${env.reason}.steps`, { returnObjects: true })),
              }
            : undefined;

    return (
        <div className="ps-wrap">
            <style>{`
                .ps-wrap { display: flex; flex-direction: column; gap: 14px; }
                .ps-state { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 14px; border-radius: 12px; background: var(--bg-color, #f7f7f7); }
                .ps-state.on { background: var(--success-bg); }
                .ps-text { flex: 1; min-width: 180px; display: flex; flex-direction: column; gap: 3px; }
                .ps-title { font-size: .98rem; font-weight: 800; color: var(--text-primary, #222); }
                .ps-state.on .ps-title { color: var(--success); }
                .ps-sub { font-size: .8rem; color: var(--text-secondary, #888); line-height: 1.55; word-break: keep-all; }
                .ps-btn { padding: 11px 18px; font-size: .92rem; font-weight: 700; border: none; border-radius: 10px; background: var(--accent, #1a73e8); color: #fff; cursor: pointer; font-family: inherit; }
                .ps-btn.ghost { background: none; border: 1px solid var(--border-color, #ddd); color: var(--text-secondary, #888); }
                .ps-btn:disabled { opacity: .5; cursor: default; }

                .ps-guide { padding: 14px; border-radius: 12px; border: 1px solid var(--warning); background: var(--warning-bg); }
                .ps-guide-title { margin: 0 0 8px; font-size: .92rem; font-weight: 800; color: var(--text-primary, #333); word-break: keep-all; }
                .ps-steps { margin: 0; padding-left: 20px; color: var(--text-primary, #444); font-size: .86rem; line-height: 1.85; word-break: keep-all; }

                .ps-tips { border: 1px solid var(--border-color, #eee); border-radius: 12px; overflow: hidden; }
                .ps-tips-head { width: 100%; padding: 12px 14px; background: none; border: none; text-align: left; font-family: inherit; font-size: .88rem; font-weight: 700; color: var(--text-primary, #444); cursor: pointer; }
                .ps-tips-body { padding: 0 14px 14px; margin: 0; padding-left: 34px; font-size: .84rem; line-height: 1.85; color: var(--text-secondary, #777); word-break: keep-all; }
            `}</style>

            <div className={`ps-state ${pushOn ? 'on' : ''}`}>
                <span className="ps-text">
                    <span className="ps-title">{pushOn ? t('push.stateOn') : t('push.stateOff')}</span>
                    <span className="ps-sub">
                        {pushOn ? t('push.subOn') : env.ok ? t('push.subCanEnable') : t('push.subCannot')}
                    </span>
                </span>
                {pushOn ? (
                    <button className="ps-btn ghost" onClick={disable} disabled={busy}>
                        {busy ? t('push.busy') : t('push.turnOff')}
                    </button>
                ) : (
                    env.ok && (
                        <button className="ps-btn" onClick={enable} disabled={busy}>
                            {busy ? t('push.busy') : t('push.turnOn')}
                        </button>
                    )
                )}
            </div>

            {guide && (
                <div className="ps-guide">
                    <p className="ps-guide-title">⚠️ {guide.title}</p>
                    <ol className="ps-steps">
                        {guide.steps.map((step, i) => (
                            <li key={i}>{step}</li>
                        ))}
                    </ol>
                </div>
            )}

            {/* 안드로이드는 켜도 기기가 알림을 늦추는 일이 있다. 코드로는 못 고치고 설정으로만 된다. */}
            {isAndroid() && (
                <div className="ps-tips">
                    <button className="ps-tips-head" onClick={() => setOpenTips(!openTips)}>
                        {openTips ? '▾' : '▸'} {t('push.androidTips')}
                    </button>
                    {openTips && (
                        <ol className="ps-tips-body">
                            {
                                /** @type {string[]} */ (t('push.androidSteps', { returnObjects: true })).map(
                                    (step, i) => (
                                        <li key={i}>{step}</li>
                                    ),
                                )
                            }
                        </ol>
                    )}
                </div>
            )}

            {perm === 'granted' && !pushOn && env.ok && <p className="ps-sub">{t('push.notRegistered')}</p>}
        </div>
    );
}

export default PushSetup;
