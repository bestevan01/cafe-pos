import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import { apiErrorMessage } from '../../i18n/apiError';
import { formatDate } from '../../i18n/format';
import ThemeToggle from '../../components/ThemeToggle';
import { startRegistration, WebAuthnAbortService } from '@simplewebauthn/browser';
import { useNotification } from '../../hooks/useNotification';
import Button from '../../components/ui/Button';
import PasswordStrength from '../../components/PasswordStrength';
import { isStrongPassword } from '../../utils/passwordPolicy';

/**
 * @param {object} props
 * @param {() => void} props.onBack
 * @param {() => void} props.onLogout
 */
function EditProfile({ onBack, onLogout }) {
    const { t } = useTranslation('auth');
    const { t: tc } = useTranslation('common');
    const { notify, confirm } = useNotification();
    // ---------------------------------------------------------
    // [1] 상태 관리 (State)
    // ---------------------------------------------------------
    // localStorage는 렌더링 전에도 동기적으로 읽을 수 있으므로 effect 없이 lazy initializer로 초기화
    const [user] = useState(() => {
        const userStr = localStorage.getItem('user');
        return userStr ? JSON.parse(userStr) : { id: null, name: '', username: '' };
    });
    const [passkeys, setPasskeys] = useState(/** @type {import('../../types').Passkey[]} */ ([]));
    // Safari 대응: 클릭 핸들러 안에서 옵션을 await로 받아오면 사용자 제스처가 만료돼 생체인증 팝업이 안 뜬다.
    // → 옵션을 미리 받아 두고, 클릭 시에는 await 없이 곧바로 startRegistration()을 호출한다.
    const [registerOptions, setRegisterOptions] = useState(/** @type {any} */ (null));
    const [isChangingPassword, setIsChangingPassword] = useState(false);
    const [pwForm, setPwForm] = useState({ newPassword: '', confirmPassword: '' });
    // 이름 변경 중인 패스키 id
    const [editingId, setEditingId] = useState(/** @type {string|null} */ (null));
    const [editName, setEditName] = useState('');

    // ---------------------------------------------------------
    // [2] API 및 데이터 처리
    // ---------------------------------------------------------
    const getAuthHeader = () => ({
        headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
    });

    // 등록 옵션을 미리(콜드스타트 서버를 깨우면서) 받아 둔다. 챌린지 유효시간은 5분.
    const prefetchRegisterOptions = useCallback(
        /** @param {string} userId */ async (userId) => {
            if (!userId) return;
            try {
                const resp = await axios.get(`/api/passkey/register-options?userId=${userId}`, getAuthHeader());
                setRegisterOptions(resp.data);
            } catch {
                setRegisterOptions(null);
            }
        },
        [],
    );

    const fetchPasskeys = useCallback(
        /** @param {string} userId */
        async (userId) => {
            try {
                const res = await axios.get(`/api/passkeys?userId=${userId}`, getAuthHeader());
                setPasskeys(res.data);
            } catch {
                notify(t('edit.passkeyListFailed'), {
                    icon: '⚠️',
                    dedupeKey: 'load-passkey',
                });
            }
        },
        [notify, t],
    );

    useEffect(() => {
        // 이전 화면(로그인 Conditional UI 등)에서 남은 WebAuthn 의식이 있으면 취소한다.
        // 안 그러면 "기기 등록" 시 create()를 Safari가 NotAllowedError로 막아 팝업이 안 뜬다.
        WebAuthnAbortService.cancelCeremony();

        if (user.id) {
            // fetchPasskeys/prefetchRegisterOptions는 useCallback으로 메모이즈된 비동기 함수라 setState가 await 이후에만 일어남(effect 본문에서 동기 호출 아님) — 규칙 오탐.
            // eslint-disable-next-line react-hooks/set-state-in-effect
            void fetchPasskeys(user.id);
            void prefetchRegisterOptions(user.id);
        }
    }, [user.id, fetchPasskeys, prefetchRegisterOptions]);

    const handleChangePassword = async () => {
        if (!pwForm.newPassword || !pwForm.confirmPassword) return notify(t('edit.fillAll'), { icon: '⚠️' });
        if (pwForm.newPassword !== pwForm.confirmPassword) return notify(t('edit.newMismatch'), { icon: '⚠️' });
        if (!isStrongPassword(pwForm.newPassword)) return notify(t('password.policy'), { icon: '⚠️' });
        if (!(await confirm(t('edit.confirmChange'), { confirmText: t('edit.change') }))) return;

        try {
            const res = await axios.patch(
                `/api/users/${user.id}/password`,
                {
                    newPassword: pwForm.newPassword,
                },
                getAuthHeader(),
            );

            if (res.data.success) {
                notify(t('edit.changed'), { icon: '✅' });
                setPwForm({ newPassword: '', confirmPassword: '' });
                setIsChangingPassword(false);
            }
        } catch (/** @type {any} */ err) {
            notify(apiErrorMessage(err, t('edit.changeFailed')), { icon: '⚠️' });
        }
    };

    // ---------------------------------------------------------
    // [3] 패스키(WebAuthn) 핸들러
    // ---------------------------------------------------------
    const handleRegisterPasskey = async () => {
        // 미리 받아 둔 옵션을 사용한다(없으면 폴백으로 즉석에서 받아오지만 Safari에선 팝업이 안 뜰 수 있음).
        let options = registerOptions;
        if (!options) {
            try {
                const resp = await axios.get(`/api/passkey/register-options?userId=${user.id}`, getAuthHeader());
                options = resp.data;
            } catch {
                notify(t('edit.passkeyRegisterFailed'), { icon: '⚠️' });
                return;
            }
        }
        setRegisterOptions(null); // 1회용 챌린지이므로 소진 처리

        let attResp;
        try {
            // ⚠️ 이 호출 앞에 await(네트워크)를 두면 Safari에서 제스처가 만료돼 팝업이 안 뜬다.
            attResp = await startRegistration({ optionsJSON: options });
        } catch (/** @type {any} */ error) {
            console.error('패스키 등록 오류:', error.name, error.message); // 진단용(NotAllowedError 포함)
            void prefetchRegisterOptions(user.id); // 다음 시도용 새 옵션 준비
            if (error.name === 'InvalidStateError') notify(t('edit.alreadyRegistered'), { icon: '⚠️' });
            else if (error.name !== 'NotAllowedError')
                notify(t('edit.registerError', { message: error.message }), { icon: '⚠️' });
            return;
        }

        try {
            const verificationResp = await axios.post(
                '/api/passkey/register-verify',
                {
                    userId: user.id,
                    body: attResp,
                },
                getAuthHeader(),
            );

            if (verificationResp.data.success) {
                notify(t('edit.deviceRegistered'), { icon: '✅' });
                await fetchPasskeys(user.id);
            }
        } catch (/** @type {any} */ error) {
            console.error(error);
            notify(t('edit.passkeyRegisterFailed'), { icon: '⚠️' });
        } finally {
            void prefetchRegisterOptions(user.id); // 다음 시도용 새 옵션 준비
        }
    };

    /** @param {string} credentialId */
    const handleDeletePasskey = async (credentialId) => {
        if (
            !(await confirm(t('edit.confirmDeleteDevice'), {
                title: t('edit.deleteDeviceTitle'),
                confirmText: tc('actions.delete'),
                danger: true,
            }))
        )
            return;
        try {
            await axios.delete(`/api/passkeys/${credentialId}`, getAuthHeader());
            notify(t('edit.deleted'), { icon: '✅' });
            await fetchPasskeys(user.id);
        } catch (/** @type {any} */ err) {
            notify(t('edit.deleteFailed', { message: err.message }), { icon: '⚠️' });
        }
    };

    /** @param {import('../../types').Passkey} key */
    const startRename = (key) => {
        setEditingId(key.id);
        setEditName(key['device_name'] || '');
    };

    /** @param {string} id */
    const handleRenamePasskey = async (id) => {
        const name = editName.trim();
        if (!name) return notify(t('edit.nameRequired'), { icon: '⚠️' });
        try {
            await axios.patch(`/api/passkeys/${id}`, { device_name: name }, getAuthHeader());
            setEditingId(null);
            await fetchPasskeys(user.id);
        } catch (/** @type {any} */ err) {
            notify(apiErrorMessage(err, t('edit.renameFailed')), { icon: '⚠️' });
        }
    };

    // ---------------------------------------------------------
    // [4] 렌더링 (Render)
    // ---------------------------------------------------------
    return (
        <div className="ep-container" style={{ position: 'relative' }}>
            <div style={{ position: 'absolute', top: '20px', right: '20px', zIndex: 1000 }}>
                <ThemeToggle />
            </div>

            <style>
                {`
                .ep-container { display: flex; justify-content: center; align-items: center; width: 100%; min-height: 100dvh; padding: 20px; box-sizing: border-box; background-color: var(--bg-color, #f4f6f8); transition: background-color 0.3s ease; }
                
                .ep-card { background-color: var(--card-bg, white); padding: 30px 25px; border-radius: var(--radius-lg); box-shadow: 0 10px 30px rgba(0,0,0,0.08); width: 100%; max-width: 420px; display: flex; flex-direction: column; gap: 20px; border: 1px solid var(--border-color, transparent); box-sizing: border-box; }
                .ep-header { margin: 0; text-align: center; color: var(--text-primary, #333); font-size: 1.6rem; }
                .ep-desc { text-align: center; color: var(--text-secondary, #666); font-size: 0.95rem; margin-bottom: 10px; line-height: 1.4; }

                .ep-body { display: flex; flex-direction: column; gap: 24px; }
                .ep-col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
                .ep-col-title { margin: 0; font-size: 1.1rem; color: var(--text-primary, #333); font-weight: bold; }
                
                .ep-row { display: flex; flex-direction: column; gap: 8px; width: 100%; }
                .ep-label { font-size: 0.9rem; color: var(--text-secondary, #666); font-weight: bold; }
                .ep-input { padding: 14px; border-radius: var(--radius-md); border: 1px solid var(--border-color, #ddd); font-size: 1rem; background-color: var(--bg-color, #f9f9f9); color: var(--text-primary, #333); outline: none; box-sizing: border-box; width: 100%; -webkit-appearance: none; }
                .ep-input:focus { border-color: var(--accent); }
                
                .btn-link { padding: 14px; background-color: transparent; color: var(--accent); border: 1px solid var(--accent); border-radius: var(--radius-md); cursor: pointer; font-weight: bold; font-size: 1rem; text-align: center; transition: background-color 0.2s; width: 100%; box-sizing: border-box; }
                .btn-link:active { background-color: var(--accent-bg); }
                
                .divider { margin: 5px 0; border: none; border-top: 1px solid var(--border-color, #eee); }
                
                .passkey-header { display: flex; justify-content: space-between; align-items: center; }
                .passkey-title { margin: 0; font-size: 1.1rem; color: var(--text-primary, #333); font-weight: bold; }
                
                .passkey-list { background-color: var(--bg-color, #f8f9fa); border-radius: var(--radius-md); padding: 15px; border: 1px solid var(--border-color, #eee); max-height: 250px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
                .passkey-item { display: flex; justify-content: space-between; align-items: center; padding: 12px; background-color: var(--card-bg, white); border-radius: var(--radius-md); border: 1px solid var(--border-color, #eee); }
                .pk-name { font-weight: bold; color: var(--text-primary, #333); font-size: 1rem; margin-bottom: 4px; }
                .pk-date { font-size: 0.8rem; color: var(--text-secondary, #888); }
                .btn-del { padding: 8px 12px; background-color: var(--danger-bg); color: var(--danger); border: none; border-radius: var(--radius-sm); cursor: pointer; font-size: 0.85rem; font-weight: bold; transition: background-color 0.2s; }
                .pk-actions { display: flex; gap: 6px; align-items: center; flex-shrink: 0; }
                .btn-pk-edit { padding: 7px 10px; background-color: transparent; color: var(--accent); border: 1px solid var(--border-color, #ddd); border-radius: var(--radius-sm); cursor: pointer; font-size: 0.9rem; line-height: 1; }
                .pk-rename-input { flex: 1; min-width: 0; margin-right: 8px; padding: 9px 10px; border-radius: var(--radius-sm); border: 1px solid var(--accent); font-size: 0.95rem; background-color: var(--bg-color, #f9f9f9); color: var(--text-primary, #333); outline: none; }
                .btn-pk-save { padding: 8px 12px; background-color: var(--accent); color: var(--on-accent, #fff); border: none; border-radius: var(--radius-sm); cursor: pointer; font-size: 0.85rem; font-weight: bold; }
                .btn-pk-cancel { padding: 8px 10px; background-color: transparent; color: var(--text-secondary, #888); border: none; border-radius: var(--radius-sm); cursor: pointer; font-size: 0.85rem; font-weight: bold; }
                
                .footer-btns { display: flex; justify-content: space-between; gap: 10px; margin-top: 10px; }
                .ep-pw-form { display: flex; flex-direction: column; gap: 20px; }

                /* 다크모드 오버라이드 */
                [data-theme='dark'] .btn-link { color: #4facfe; border-color: #4facfe; }
                [data-theme='dark'] .btn-link:active { background-color: rgba(79, 172, 254, 0.1); }
                [data-theme='dark'] .btn-del { background-color: rgba(220, 53, 69, 0.2); color: #ff8a80; }

                /* 🖥️ 데스크톱: 카드를 넓혀 2열(계정 정보 | 패스키 관리)로 배치해 좌우 여백을 줄인다. 모바일은 단일 컬럼 유지. */
                @media (min-width: 769px) {
                    .ep-card-wide { max-width: 760px; }
                    .ep-card-wide .ep-body { flex-direction: row; align-items: stretch; gap: 0; }
                    .ep-card-wide .ep-col { flex: 1; padding: 0 14px; }
                    .ep-card-wide .ep-col:first-child { padding-left: 0; }
                    .ep-card-wide .ep-col:last-child { padding-right: 0; border-left: 1px solid var(--border-color, #eee); }
                    /* 푸터 버튼 간격(28px)을 컬럼 간격(14px×2)과 맞춰, 컬럼 내용과 아래 버튼의 좌·우 가장자리를 정렬 */
                    .ep-card-wide .footer-btns { gap: 28px; }
                }
                `}
            </style>

            <div className={`ep-card${isChangingPassword ? '' : ' ep-card-wide'}`}>
                {isChangingPassword ? (
                    // 1. 비밀번호 변경 화면
                    <form
                        className="ep-pw-form"
                        onSubmit={(e) => {
                            e.preventDefault();
                            void handleChangePassword();
                        }}
                    >
                        <h2 className="ep-header">{t('edit.pwTitle')}</h2>
                        <p className="ep-desc">
                            {t('edit.pwDesc1')}
                            <br />
                            {t('edit.pwDesc2')}
                        </p>
                        {/* Safari가 '강력한 암호 자동 생성'을 제안하려면 username 컨텍스트가 필요(화면엔 숨김).
                            없으면 이 계정의 기존 저장 비밀번호 자동완성을 띄운다. */}
                        <input
                            type="text"
                            name="username"
                            value={user.username}
                            autoComplete="username"
                            readOnly
                            tabIndex={-1}
                            aria-hidden="true"
                            style={{
                                position: 'absolute',
                                width: 1,
                                height: 1,
                                padding: 0,
                                border: 0,
                                opacity: 0,
                                pointerEvents: 'none',
                            }}
                        />
                        <div className="ep-row" style={{ gap: '12px', margin: '15px 0' }}>
                            <input
                                type="password"
                                placeholder={t('fields.newPassword')}
                                value={pwForm.newPassword}
                                onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                                className="ep-input"
                                autoComplete="new-password"
                            />
                            <input
                                type="password"
                                placeholder={t('fields.newPasswordConfirm')}
                                value={pwForm.confirmPassword}
                                onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
                                className="ep-input"
                                autoComplete="new-password"
                            />
                        </div>
                        <PasswordStrength password={pwForm.newPassword} confirmPassword={pwForm.confirmPassword} />
                        <div className="footer-btns">
                            <Button
                                type="button"
                                variant="neutral"
                                onClick={() => setIsChangingPassword(false)}
                                style={{ flex: 1, padding: 14 }}
                            >
                                {tc('actions.cancel')}
                            </Button>
                            <Button
                                type="submit"
                                style={{ flex: 1, padding: 14 }}
                                disabled={
                                    !isStrongPassword(pwForm.newPassword) ||
                                    pwForm.newPassword !== pwForm.confirmPassword
                                }
                            >
                                {t('edit.pwSave')}
                            </Button>
                        </div>
                    </form>
                ) : (
                    // 2. 메인 내 정보 화면
                    <>
                        <h2 className="ep-header">{t('edit.title')}</h2>
                        <div className="ep-body">
                            <section className="ep-col">
                                <h3 className="ep-col-title">{t('edit.accountTitle')}</h3>
                                <div className="ep-row">
                                    <label className="ep-label">{t('edit.labelUsername')}</label>
                                    <input type="text" value={user.username} disabled className="ep-input" />
                                </div>
                                <div className="ep-row">
                                    <label className="ep-label">{t('edit.labelName')}</label>
                                    <input type="text" value={user.name} disabled className="ep-input" />
                                </div>
                                <button onClick={() => setIsChangingPassword(true)} className="btn-link">
                                    {t('edit.changePassword')}
                                </button>
                            </section>
                            <section className="ep-col">
                                <div className="passkey-header">
                                    <h3 className="passkey-title">{t('edit.passkeyTitle')}</h3>
                                    <Button size="sm" onClick={handleRegisterPasskey}>
                                        {t('edit.registerDevice')}
                                    </Button>
                                </div>
                                <div className="passkey-list">
                                    {passkeys.length === 0 ? (
                                        <p
                                            style={{
                                                textAlign: 'center',
                                                color: 'var(--text-secondary)',
                                                padding: '20px 0',
                                                margin: 0,
                                            }}
                                        >
                                            {t('edit.noDevices')}
                                        </p>
                                    ) : (
                                        passkeys.map((key) => (
                                            <div key={key.id} className="passkey-item">
                                                {editingId === key.id ? (
                                                    <>
                                                        <input
                                                            className="pk-rename-input"
                                                            value={editName}
                                                            maxLength={50}
                                                            autoFocus
                                                            onChange={(e) => setEditName(e.target.value)}
                                                            onKeyDown={(e) => {
                                                                if (e.key === 'Enter') void handleRenamePasskey(key.id);
                                                                else if (e.key === 'Escape') setEditingId(null);
                                                            }}
                                                        />
                                                        <div className="pk-actions">
                                                            <button
                                                                onClick={() => handleRenamePasskey(key.id)}
                                                                className="btn-pk-save"
                                                            >
                                                                {tc('actions.save')}
                                                            </button>
                                                            <button
                                                                onClick={() => setEditingId(null)}
                                                                className="btn-pk-cancel"
                                                            >
                                                                {tc('actions.cancel')}
                                                            </button>
                                                        </div>
                                                    </>
                                                ) : (
                                                    <>
                                                        <div>
                                                            <div className="pk-name">{key['device_name']}</div>
                                                            <div className="pk-date">{formatDate(key.created_at)}</div>
                                                        </div>
                                                        <div className="pk-actions">
                                                            <button
                                                                onClick={() => startRename(key)}
                                                                className="btn-pk-edit"
                                                                aria-label={t('edit.rename')}
                                                            >
                                                                {t('edit.rename')}
                                                            </button>
                                                            <button
                                                                onClick={() => handleDeletePasskey(key.id)}
                                                                className="btn-del"
                                                            >
                                                                {tc('actions.delete')}
                                                            </button>
                                                        </div>
                                                    </>
                                                )}
                                            </div>
                                        ))
                                    )}
                                </div>
                            </section>
                        </div>
                        <div className="footer-btns">
                            <Button variant="neutral" onClick={onBack} style={{ flex: 1, padding: 14 }}>
                                {tc('actions.back')}
                            </Button>
                            <Button variant="danger" onClick={onLogout} style={{ flex: 1, padding: 14 }}>
                                {tc('actions.logout')}
                            </Button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

export default EditProfile;
