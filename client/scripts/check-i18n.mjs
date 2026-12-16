// 번역 파일 점검. 사용: npm run i18n:check [-- --strict] [-- --hardcoded]
//
// 기본 검사 (항상 실패 처리):
//   - 영어·베트남어에 한국어에 없는 키가 있다  → 오타이거나 지워진 키
//   - {{값}} 자리표시자가 한국어와 다르다       → 값이 안 들어가거나 엉뚱한 글자가 찍힌다
//   - JSON이 깨졌다
//
// --strict  한국어에는 있는데 en·vi에 비어 있는 키도 실패로 본다. 번역이 끝난 언어에 쓴다.
//           (끝나지 않은 동안은 폴백으로 한국어가 보이므로 기본은 개수만 알려 준다.)
// --hardcoded  locales 밖의 소스에 남은 한글 문자열 줄 수를 파일별로 센다. 추출 진행도 확인용.
//           (주석은 제외. 줄 단위 근사치라 정확한 개수가 아니라 '얼마나 남았나'를 보는 용도.)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localesDir = path.join(root, 'src', 'locales');
const BASE = 'ko';
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
const TARGETS = ['en', 'vi'];
const strict = process.argv.includes('--strict');
const hardcoded = process.argv.includes('--hardcoded');

let failed = false;
const fail = (msg) => {
    failed = true;
    console.error(`✗ ${msg}`);
};

/** 중첩 객체를 'a.b.c' 키 → 문자열 표로 편다. */
function flatten(obj, prefix = '', out = {}) {
    for (const [k, v] of Object.entries(obj)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === 'object') flatten(v, key, out);
        else out[key] = String(v);
    }
    return out;
}

const placeholders = (s) =>
    [...s.matchAll(/\{\{\s*([\w.]+)[^}]*\}\}/g)]
        .map((m) => m[1])
        .sort()
        .join(',');

function readNs(lng, file) {
    const p = path.join(localesDir, lng, file);
    if (!fs.existsSync(p)) return null;
    try {
        return flatten(JSON.parse(fs.readFileSync(p, 'utf8')));
    } catch (e) {
        fail(`${lng}/${file}: JSON 오류 — ${e.message}`);
        return {};
    }
}

const files = fs.readdirSync(path.join(localesDir, BASE)).filter((f) => f.endsWith('.json'));
let totalKeys = 0;
const missing = Object.fromEntries(TARGETS.map((l) => [l, 0]));

for (const file of files) {
    const ko = readNs(BASE, file) ?? {};
    totalKeys += Object.keys(ko).length;
    for (const lng of TARGETS) {
        const tr = readNs(lng, file);
        if (tr === null) {
            missing[lng] += Object.keys(ko).length;
            if (strict) fail(`${lng}/${file}: 파일이 없습니다`);
            continue;
        }
        // 복수형 키(key_one, key_other …)는 한국어의 key 하나에 대응한다.
        const baseOf = (key) => key.replace(PLURAL_SUFFIX, '');
        /** @type {Map<string, string[]>} 한국어 키 → 그 번역 변형들(복수형이면 여러 개) */
        const variants = new Map();
        for (const key of Object.keys(tr)) {
            const base = key in ko ? key : baseOf(key);
            if (!(base in ko)) fail(`${lng}/${file}: 한국어에 없는 키 '${key}'`);
            else variants.set(base, [...(variants.get(base) ?? []), key]);
        }
        for (const [key, value] of Object.entries(ko)) {
            const keys = variants.get(key) ?? [];
            if (keys.length === 0 || keys.every((k) => tr[k] === '')) {
                missing[lng]++;
                if (strict) fail(`${lng}/${file}: 번역 없음 '${key}'`);
                continue;
            }
            for (const k of keys) {
                // _other(또는 복수형이 아닌 키)는 한국어와 같아야 한다. _one 등은 숫자를 글자로 풀어 쓸 수 있어 부분집합이면 된다.
                const isMain = k === key || k.endsWith('_other');
                const got = placeholders(tr[k]);
                const want = placeholders(value);
                const ok = isMain
                    ? got === want
                    : got
                          .split(',')
                          .filter(Boolean)
                          .every((x) => want.split(',').includes(x));
                if (!ok)
                    fail(`${lng}/${file}: '${k}'의 {{값}}이 한국어와 다릅니다 (${want || '없음'} ↔ ${got || '없음'})`);
            }
        }
    }
}
// 한국어에 없는 파일이 en·vi에만 있는 경우
for (const lng of TARGETS) {
    const dir = path.join(localesDir, lng);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir))
        if (f.endsWith('.json') && !files.includes(f)) fail(`${lng}/${f}: 한국어에 없는 파일`);
}

console.log(`키 ${totalKeys}개 (ko 기준) · 미번역 en ${missing.en}개, vi ${missing.vi}개`);

if (hardcoded) {
    const srcDir = path.join(root, 'src');
    const rows = [];
    const walk = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) {
                if (p !== localesDir) walk(p);
            } else if (/\.(jsx?|tsx?)$/.test(e.name)) {
                let inBlock = false;
                let n = 0;
                for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
                    const t = line.trim();
                    if (inBlock) {
                        if (t.includes('*/')) inBlock = false;
                        continue;
                    }
                    if (t.startsWith('/*')) {
                        if (!t.includes('*/')) inBlock = true;
                        continue;
                    }
                    if (t.startsWith('//') || t.startsWith('*')) continue;
                    if (/[가-힣]/.test(t.replace(/\/\/.*$/, ''))) n++;
                }
                if (n) rows.push([n, path.relative(root, p)]);
            }
        }
    };
    walk(srcDir);
    rows.sort((a, b) => b[0] - a[0]);
    for (const [n, f] of rows) console.log(`${String(n).padStart(5)}  ${f}`);
    console.log(`한글이 남은 줄 합계: ${rows.reduce((s, [n]) => s + n, 0)} (${rows.length}개 파일)`);
}

process.exit(failed ? 1 : 0);
