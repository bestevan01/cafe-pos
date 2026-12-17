import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { apiErrorMessage } from '../i18n/apiError';
import StatCard from './stats/StatCard';
import Button from './ui/Button';
import { useNotification } from '../hooks/useNotification';
import { confirmStaleTranslations } from '../utils/staleTranslations';

const authCfg = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });

/**
 * 위생 점검 안내 문구 — 매장별 지침을 직원 점검 화면 위쪽에 보여준다.
 *
 * 누가 점검할지 같은 지침은 매장마다 다르고(코드는 매장끼리 공유한다), 앱은 누가 시트 기입·
 * 음료 제조를 맡았는지 모르므로 막을 수 없다. 그래서 규칙으로 강제하지 않고 문구로 안내한다.
 */
function HygieneGuideEditor() {
    const { t } = useTranslation('hygiene');
    const { t: tc } = useTranslation('common');
    const { notify, confirm } = useNotification();
    const [value, setValue] = useState('');
    const [saved, setSaved] = useState('');
    const [tr, setTr] = useState({ en: '', vi: '' });
    const [savedTr, setSavedTr] = useState({ en: '', vi: '' });
    const [showTr, setShowTr] = useState(false);
    const [meta, setMeta] = useState(/** @type {{updated_at?: string, updated_by_name?: string}|null} */ (null));
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        try {
            const res = await axios.get('/api/admin/hygiene/guide', authCfg());
            setValue(res.data.value ?? '');
            setSaved(res.data.value ?? '');
            const next = { en: res.data.value_en ?? '', vi: res.data.value_vi ?? '' };
            setTr(next);
            setSavedTr(next);
            setMeta(res.data.value ? res.data : null);
        } catch {
            notify(i18n.t('hygiene:guide.loadFailed'), { icon: '⚠️', dedupeKey: 'load-hygiene-guide' });
        } finally {
            setLoading(false);
        }
    }, [notify]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void load();
    }, [load]);

    const save = async () => {
        // 한국어를 새로 썼는데 번역은 예전 그대로면, 그 언어 직원에게는 이전 안내가 보인다. 저장 전에 묻는다.
        if (value.trim() && value.trim() !== saved.trim()) {
            const stale = /** @type {const} */ (['en', 'vi']).filter(
                (l) => savedTr[l].trim() && tr[l].trim() === savedTr[l].trim(),
            );
            if (!(await confirmStaleTranslations(confirm, [...stale]))) {
                setShowTr(true); // 번역 칸을 펼쳐 바로 고칠 수 있게 한다. 한국어 입력은 그대로 둔다.
                return;
            }
        }
        setSaving(true);
        try {
            await axios.put('/api/admin/hygiene/guide', { value, value_en: tr.en, value_vi: tr.vi }, authCfg());
            notify(value.trim() ? t('guide.saved') : t('guide.cleared'), { icon: '✅' });
            await load();
        } catch (/** @type {any} */ err) {
            notify(apiErrorMessage(err, t('guide.saveFailed')), { icon: '⚠️' });
        } finally {
            setSaving(false);
        }
    };

    const dirty = value.trim() !== saved.trim() || tr.en !== savedTr.en || tr.vi !== savedTr.vi;

    return (
        <StatCard
            title={t('guide.title')}
            icon="📢"
            wide
            loading={loading}
            subtitle={meta?.updated_by_name ? t('guide.updatedBy', { name: meta.updated_by_name }) : null}
        >
            <style>{`
                .hg-hint { font-size: .78rem; color: var(--text-secondary, #999); margin: 0 0 10px; line-height: 1.6; word-break: keep-all; }
                .hg-text { width: 100%; min-height: 96px; padding: 10px; box-sizing: border-box; border: 1px solid var(--border-color, #ddd); border-radius: 10px; background: var(--bg-color, #fff); color: var(--text-primary, #222); font-family: inherit; font-size: .92rem; line-height: 1.6; resize: vertical; }
                .hg-foot { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 8px; }
                .hg-count { font-size: .76rem; color: var(--text-secondary, #aaa); }
            `}</style>
            <p className="hg-hint">{t('guide.hint')}</p>
            <textarea
                className="hg-text"
                value={value}
                maxLength={1000}
                onChange={(e) => setValue(e.target.value)}
                placeholder={t('guide.placeholder')}
            />
            <button
                type="button"
                className="ti-toggle"
                style={{ marginTop: 8 }}
                aria-expanded={showTr}
                onClick={() => setShowTr((v) => !v)}
            >
                🌐 {t('guide.translationsToggle')}
            </button>
            {showTr && (
                <>
                    <p className="hg-hint">{t('guide.translationsHint')}</p>
                    {
                        /** @type {const} */ (['en', 'vi']).map((lang) => (
                            <textarea
                                key={lang}
                                className="hg-text"
                                style={{ marginBottom: 6 }}
                                value={tr[lang]}
                                maxLength={2000}
                                onChange={(e) => setTr((prev) => ({ ...prev, [lang]: e.target.value }))}
                                placeholder={tc(`translations.${lang}`)}
                                aria-label={tc(`translations.${lang}`)}
                            />
                        ))
                    }
                </>
            )}
            <div className="hg-foot">
                <span className="hg-count">{value.length} / 1000</span>
                <Button onClick={save} disabled={saving || !dirty}>
                    {saving ? t('guide.saving') : tc('actions.save')}
                </Button>
            </div>
        </StatCard>
    );
}

export default HygieneGuideEditor;
